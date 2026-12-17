import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeftRight,
  Plus,
  Trash2,
  Users,
  LogOut,
  CheckCircle2,
  UserPlus,
  UserMinus,
  Check,
  Mail,
  Clock,
  Link2,
  Crown,
  Pencil,
  History,
  ChevronRight,
  Search,
  Shield,
  Star,
  UtensilsCrossed,
  X,
  Dices,
  Shuffle,
} from 'lucide-react';
import { api } from '../lib/api';
import { copyTextToClipboard, getAppShareBaseUrl } from '../lib/clipboard';
import type { ShowToastFn } from '../lib/toast';
import { usePageView } from '../lib/track';
import {
  BENCH_DEFAULT_PER_TEAM,
  BENCH_MAX_PER_TEAM,
  BENCH_MIN_PER_TEAM,
  BENCH_PER_TEAM_PRESETS,
  buildDiningInviteLink,
  buildRoomInviteLink,
  canCreateDiningRoom,
  canDeleteRoomHistory,
  canKickRoomMember,
  canManageRoom,
  canManageRoomCaptain,
  canRepositionRoomMembers,
  DINING_CAPACITY_PRESETS,
  DINING_COST_MODE_LABELS,
  DINING_DEFAULT_CAPACITY,
  DINING_MAX_CAPACITY,
  DINING_MIN_CAPACITY,
  formatDiningInviteShareText,
  formatRoomInviteShareText,
  formatRoomScheduleLabel,
  getBenchMembersBySide,
  getDefaultRoomScheduledAt,
  getDiningCapacity,
  getDiningMembers,
  getMemberRoomTeam,
  getPerTeamBenchLimit,
  getRecentEndedMatchBannerState,
  getRoomAllStarterMembers,
  getRoomCaptainId,
  getRoomDisplayState,
  getRoomModeChangeBlockReason,
  getRoomPostMatchRatingProgress,
  getRoomTeamCount,
  getRoomTeamCountChangeBlockReason,
  getRoomTeamLabel,
  getRoomTeams,
  getRoomTeamTextColor,
  getRoomTotalStarterSlots,
  getTeamSlotIndex,
  isBenchTeamSlot,
  isDiningRoom,
  isHalfCourtBallSpinEligible,
  isMultiTeamMode,
  isRoomInBallSpinCollectingOrSelf,
  isStarterTeamSlot,
  isUserInBallSpinPool,
  repositionRoomMember,
  ROOM_MODE_CONFIGS,
  ROOM_MODES,
  ROOM_TEAM_COUNT_DEFAULT,
  ROOM_TEAM_COUNT_OPTIONS,
  sortActiveRoomsBySchedule,
  type RoomRepositionTarget,
} from '../shared/scoring';
import type {
  BootstrapResponse,
  DiningCostMode,
  DiningJoinRequest,
  MatchRoom,
  PlayerSummary,
  PublicPlayer,
  RoomCourtType,
  RoomGroupingMode,
  RoomInviteRecord,
  RoomMode,
  RoomSlotMember,
  RoomTeamSlot,
} from '../shared/types';
import { PlayerAvatar, SuperAdminAvatar } from './PlayerAvatar';
import { useRoomRosterDrag } from '../hooks/useRoomRosterDrag';
import { BottomSheetModal } from './BottomSheetModal';
import { DiningRoomCard } from './DiningRoomCard';
import { HalfCourtBallSpinModal } from './HalfCourtBallSpinModal';
import { PostMatchRateSheet } from './PostMatchRateSheet';
import { RoomInviteModal } from './RoomInviteModal';
import { UpcomingRoomsCarousel } from './UpcomingRoomsCarousel';

interface RoomsViewProps {
  rooms: MatchRoom[];
  roomHistory: MatchRoom[];
  players: PlayerSummary[];
  spectators?: PublicPlayer[];
  currentUser: PublicPlayer | null;
  focusRoomRequest?: { roomId: string; openPostMatchRate?: boolean; seq: number } | null;
  onFocusRoomHandled?: () => void;
  openRecordsSeq?: number;
  openCreateSeq?: number;
  onRequireAuth: () => void;
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: ShowToastFn;
  onSelectPlayer: (playerId: string) => void;
  onViewActivity: (playerId: string) => void;
  hasDetailOverlay?: boolean;
}

const HALF_MODES: RoomMode[] = ['half_2v2', 'half_3v3', 'half_4v4'];
const DINING_COST_OPTIONS: DiningCostMode[] = ['aa', 'host_treat', 'tbd'];
const HISTORY_PAGE_SIZE = 10;

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function getDefaultScheduleInput(): string {
  return toLocalDateTimeInputValue(getDefaultRoomScheduledAt());
}

function formatRoomSchedule(iso?: string): string {
  return formatRoomScheduleLabel(iso);
}

export const RoomsView: React.FC<RoomsViewProps> = ({
  rooms,
  roomHistory,
  players,
  spectators = [],
  currentUser,
  focusRoomRequest,
  onFocusRoomHandled,
  openRecordsSeq = 0,
  openCreateSeq = 0,
  onRequireAuth,
  onDataUpdate,
  onToast,
  onSelectPlayer,
  onViewActivity,
  hasDetailOverlay = false,
}) => {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [postMatchRateRoomId, setPostMatchRateRoomId] = useState<string | null>(null);
  const [endScoreRed, setEndScoreRed] = useState('');
  const [endScoreBlue, setEndScoreBlue] = useState('');
  const [scoreModalRoom, setScoreModalRoom] = useState<MatchRoom | null>(null);
  const [scoreRedInput, setScoreRedInput] = useState('');
  const [scoreBlueInput, setScoreBlueInput] = useState('');
  const [savingScore, setSavingScore] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'basketball' | 'dining'>('all');
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyVisibleLimit, setHistoryVisibleLimit] = useState(HISTORY_PAGE_SIZE);
  const [createOpen, setCreateOpen] = useState(false);

  usePageView('sheet_room_create', { pageType: 'sheet', active: createOpen });
  usePageView('sheet_room_records', { pageType: 'sheet', active: historyOpen });
  const [courtType, setCourtType] = useState<RoomCourtType>('half');
  const [mode, setMode] = useState<RoomMode>('half_4v4');
  const [teamCount, setTeamCount] = useState<number>(ROOM_TEAM_COUNT_DEFAULT);
  const [groupingMode, setGroupingMode] = useState<RoomGroupingMode>('manual');
  const [benchLimit, setBenchLimit] = useState<number>(BENCH_DEFAULT_PER_TEAM * 2);
  const [diningCapacity, setDiningCapacity] = useState<number>(DINING_DEFAULT_CAPACITY);
  const [diningCostMode, setDiningCostMode] = useState<DiningCostMode>('aa');
  const [title, setTitle] = useState('');
  const [courtNote, setCourtNote] = useState('');
  const [scheduledAtInput, setScheduledAtInput] = useState<string>(() =>
    getDefaultScheduleInput(),
  );
  const [editingRoom, setEditingRoom] = useState<MatchRoom | null>(null);
  const [editMode, setEditMode] = useState<RoomMode>('half_4v4');
  const [editTeamCount, setEditTeamCount] = useState<number>(ROOM_TEAM_COUNT_DEFAULT);
  const [editTitle, setEditTitle] = useState('');
  const [editCourtNote, setEditCourtNote] = useState('');
  const [editScheduledAt, setEditScheduledAt] = useState('');
  const [editBenchLimit, setEditBenchLimit] = useState<number>(0);
  const [editDiningCapacity, setEditDiningCapacity] = useState<number>(DINING_DEFAULT_CAPACITY);
  const [editDiningCostMode, setEditDiningCostMode] = useState<DiningCostMode>('aa');
  const [savingEdit, setSavingEdit] = useState(false);
  const [busyRoomId, setBusyRoomId] = useState<string | null>(null);
  const [cancelingInviteIds, setCancelingInviteIds] = useState<Set<string>>(() => new Set());
  const [creating, setCreating] = useState(false);
  const [now, setNow] = useState<Date>(() => new Date());
  const [highlightedRoomId, setHighlightedRoomId] = useState<string | null>(null);
  const [inviteModalState, setInviteModalState] = useState<{
    roomId: string;
    team: RoomTeamSlot;
  } | null>(null);
  const [kickTarget, setKickTarget] = useState<{
    roomId: string;
    roomTitle: string;
    member: RoomSlotMember;
    teamLabel: string;
    wasHost: boolean;
    remainingAfterKick: number;
    isDining?: boolean;
  } | null>(null);
  const [kicking, setKicking] = useState(false);
  const [confirmDeleteHistoryId, setConfirmDeleteHistoryId] = useState<string | null>(null);
  const [pendingRoomAction, setPendingRoomAction] = useState<{
    kind: 'delete' | 'end' | 'end_dining' | 'delete_dining';
    room: MatchRoom;
  } | null>(null);

  const isSpectator = currentUser?.role === 'spectator';
  const allowCreateDining = canCreateDiningRoom(currentUser);
  const allowDeleteHistory = canDeleteRoomHistory(currentUser);

  const postMatchRateRoom = useMemo(() => {
    if (!postMatchRateRoomId) return null;
    return (
      roomHistory.find((r) => r.id === postMatchRateRoomId) ??
      rooms.find((r) => r.id === postMatchRateRoomId) ??
      null
    );
  }, [postMatchRateRoomId, roomHistory, rooms]);

  const [captainModalRoomId, setCaptainModalRoomId] = useState<string | null>(null);
  const [savingCaptainKey, setSavingCaptainKey] = useState<string | null>(null);
  const [ballSpinModalRoomId, setBallSpinModalRoomId] = useState<string | null>(null);

  const captainModalRoom = useMemo(() => {
    if (!captainModalRoomId) return null;
    return rooms.find((r) => r.id === captainModalRoomId) ?? null;
  }, [captainModalRoomId, rooms]);

  const ballSpinModalRoom = useMemo(() => {
    if (!ballSpinModalRoomId) return null;
    const found = rooms.find((r) => r.id === ballSpinModalRoomId) ?? null;
    if (!found || !isHalfCourtBallSpinEligible(found)) return null;
    if (getRoomDisplayState(found, now) === 'playing') return null;
    return found;
  }, [ballSpinModalRoomId, rooms, now]);

  const [optimisticRoomOverrides, setOptimisticRoomOverrides] = useState<
    Record<string, MatchRoom>
  >({});

  const effectiveRooms = useMemo(
    () => rooms.map((r) => optimisticRoomOverrides[r.id] ?? r),
    [rooms, optimisticRoomOverrides],
  );

  const sortedRooms = useMemo(
    () => sortActiveRoomsBySchedule(effectiveRooms),
    [effectiveRooms],
  );

  // 本地时钟刚跨过转球房开打时间、后端新分队结果尚未刷回时，主动拉一次 bootstrap 完成状态同步
  const pendingAutoSpinKey = useMemo(
    () =>
      effectiveRooms
        .filter(
          (r) =>
            isHalfCourtBallSpinEligible(r) &&
            getRoomDisplayState(r, now) === 'playing' &&
            (r.ballSpin?.pool?.length ?? 0) > 0,
        )
        .map((r) => `${r.id}:${r.ballSpin?.pool?.length ?? 0}`)
        .join('|'),
    [effectiveRooms, now],
  );
  const autoSpinSyncRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  useEffect(() => {
    if (!pendingAutoSpinKey) {
      autoSpinSyncRef.current = { key: '', at: 0 };
      return;
    }
    const nowMs = Date.now();
    if (
      autoSpinSyncRef.current.key === pendingAutoSpinKey &&
      nowMs - autoSpinSyncRef.current.at < 4000
    ) {
      return;
    }
    autoSpinSyncRef.current = { key: pendingAutoSpinKey, at: nowMs };
    let cancelled = false;
    api
      .bootstrap()
      .then((fresh) => {
        if (!cancelled) onDataUpdate(fresh);
      })
      .catch(() => {
        // Ignore transient network errors; next periodic sync will recover.
      });
    return () => {
      cancelled = true;
    };
  }, [pendingAutoSpinKey, onDataUpdate]);

  const dismissedStorageKey = currentUser
    ? `yqhp_dismissed_ended_rooms_${currentUser.id}`
    : 'yqhp_dismissed_ended_rooms_guest';

  const [dismissedEndedRoomIds, setDismissedEndedRoomIds] = useState<string[]>(() => {
    if (!dismissedStorageKey || typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(dismissedStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (!dismissedStorageKey || typeof window === 'undefined') {
      setDismissedEndedRoomIds([]);
      return;
    }
    try {
      const raw = window.localStorage.getItem(dismissedStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      setDismissedEndedRoomIds(
        Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [],
      );
    } catch {
      setDismissedEndedRoomIds([]);
    }
  }, [dismissedStorageKey]);

  const handleDismissEndedRoom = useCallback(
    (roomId: string) => {
      setDismissedEndedRoomIds((prev) => {
        if (prev.includes(roomId)) return prev;
        const activeHistoryIds = new Set(roomHistory.map((r) => r.id));
        const next = [...prev.filter((id) => activeHistoryIds.has(id)), roomId];
        if (dismissedStorageKey && typeof window !== 'undefined') {
          try {
            window.localStorage.setItem(dismissedStorageKey, JSON.stringify(next));
          } catch {
            // ignore storage quota errors
          }
        }
        return next;
      });
    },
    [dismissedStorageKey, roomHistory],
  );

  const recentEndedRateableMatches = useMemo(() => {
    const dismissedSet = new Set(dismissedEndedRoomIds);
    const result: Array<{ room: MatchRoom; label: '刚结束' | '昨晚结束' }> = [];
    for (const r of roomHistory) {
      if (isDiningRoom(r) || dismissedSet.has(r.id)) continue;
      const banner = getRecentEndedMatchBannerState(r.endedAt ?? r.scheduledAt ?? r.createdAt, now);
      if (!banner.visible) continue;
      if (getRoomPostMatchRatingProgress(r, players, currentUser?.id).total === 0) continue;
      result.push({ room: r, label: banner.label });
      if (result.length >= 2) break;
    }
    return result;
  }, [roomHistory, players, currentUser?.id, now, dismissedEndedRoomIds]);

  const openScoreEditor = (room: MatchRoom) => {
    setScoreModalRoom(room);
    setScoreRedInput(typeof room.scoreRed === 'number' ? String(room.scoreRed) : '');
    setScoreBlueInput(typeof room.scoreBlue === 'number' ? String(room.scoreBlue) : '');
  };

  const handleSaveScore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scoreModalRoom || savingScore) return;
    const redRaw = scoreRedInput.trim();
    const blueRaw = scoreBlueInput.trim();
    if ((redRaw && !blueRaw) || (!redRaw && blueRaw)) {
      onToast('请同时填写红蓝双方比分，或均留空以清空比分');
      return;
    }
    let nextRed: number | null = null;
    let nextBlue: number | null = null;
    if (redRaw && blueRaw) {
      const parsedRed = Number(redRaw);
      const parsedBlue = Number(blueRaw);
      if (
        !Number.isInteger(parsedRed) ||
        !Number.isInteger(parsedBlue) ||
        parsedRed < 0 ||
        parsedRed > 999 ||
        parsedBlue < 0 ||
        parsedBlue > 999
      ) {
        onToast('比分需为 0-999 的整数');
        return;
      }
      nextRed = parsedRed;
      nextBlue = parsedBlue;
    }
    setSavingScore(true);
    try {
      const next = await api.updateRoomScore(scoreModalRoom.id, nextRed, nextBlue);
      onDataUpdate(next);
      setScoreModalRoom(null);
      onToast(
        nextRed === null
          ? '已清空该场比分'
          : `已记录比分：红 ${nextRed} : ${nextBlue} 蓝`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存比分失败');
    } finally {
      setSavingScore(false);
    }
  };

  const liveEditingRoom = useMemo(() => {
    if (!editingRoom) return null;
    return rooms.find((r) => r.id === editingRoom.id) ?? editingRoom;
  }, [rooms, editingRoom]);

  const historyCounts = useMemo(() => {
    let basketball = 0;
    let dining = 0;
    for (const r of roomHistory) {
      if (isDiningRoom(r)) dining += 1;
      else basketball += 1;
    }
    return { all: roomHistory.length, basketball, dining };
  }, [roomHistory]);

  const filteredHistory = useMemo(() => {
    const byType =
      historyFilter === 'all'
        ? roomHistory
        : roomHistory.filter((room) =>
            historyFilter === 'dining' ? isDiningRoom(room) : !isDiningRoom(room),
          );
    const q = historyQuery.trim().toLowerCase();
    if (!q) return byType;
    return byType.filter((room) => {
      if (
        room.title.toLowerCase().includes(q) ||
        room.courtNote.toLowerCase().includes(q) ||
        room.creatorNickname.toLowerCase().includes(q) ||
        (ROOM_MODE_CONFIGS[room.mode]?.label ?? '').toLowerCase().includes(q)
      ) {
        return true;
      }
      const rosterNames = [
        ...getDiningMembers(room).map((m) => m.nickname),
        ...getRoomAllStarterMembers(room).map((m) => m.nickname),
        ...room.bench.map((b) => b.nickname),
      ];
      return rosterNames.some((name) => name.toLowerCase().includes(q));
    });
  }, [roomHistory, historyFilter, historyQuery]);

  const openEditModal = (room: MatchRoom) => {
    setEditingRoom(room);
    setEditMode(room.mode);
    setEditTeamCount(getRoomTeamCount(room));
    setEditTitle(room.title);
    setEditCourtNote(room.courtNote);
    const parsedMs = room.scheduledAt ? Date.parse(room.scheduledAt) : Number.NaN;
    setEditScheduledAt(
      Number.isFinite(parsedMs)
        ? toLocalDateTimeInputValue(new Date(parsedMs))
        : getDefaultScheduleInput(),
    );
    setEditBenchLimit(room.benchLimit);
    setEditDiningCapacity(getDiningCapacity(room));
    setEditDiningCostMode(room.diningCostMode ?? 'aa');
  };

  const handleEditModeSelect = (nextMode: RoomMode) => {
    if (!liveEditingRoom) return;
    const wasAllowBench = ROOM_MODE_CONFIGS[editMode].allowBench;
    const nextAllowBench = ROOM_MODE_CONFIGS[nextMode].allowBench;
    setEditMode(nextMode);
    if (!isMultiTeamMode(nextMode)) {
      setEditTeamCount(ROOM_TEAM_COUNT_DEFAULT);
    }
    if (nextAllowBench && !wasAllowBench) {
      setEditBenchLimit(
        liveEditingRoom.mode === 'full_5v5'
          ? liveEditingRoom.benchLimit
          : BENCH_DEFAULT_PER_TEAM * 2,
      );
    }
  };

  const handleUpdateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!liveEditingRoom || !currentUser) return;
    setSavingEdit(true);
    try {
      const parsedDate = editScheduledAt ? new Date(editScheduledAt) : null;
      const scheduledAt =
        parsedDate && Number.isFinite(parsedDate.getTime())
          ? parsedDate.toISOString()
          : undefined;
      if (isDiningRoom(liveEditingRoom)) {
        const next = await api.updateRoom(liveEditingRoom.id, {
          title: editTitle.trim(),
          courtNote: editCourtNote.trim(),
          scheduledAt,
          diningCapacity: editDiningCapacity,
          diningCostMode: editDiningCostMode,
        });
        onDataUpdate(next);
        setEditingRoom(null);
        onToast('约饭局信息已更新');
        return;
      }
      const isPlaying = getRoomDisplayState(liveEditingRoom, now) === 'playing';
      const effectiveMode = isPlaying ? liveEditingRoom.mode : editMode;
      const next = await api.updateRoom(liveEditingRoom.id, {
        title: editTitle.trim(),
        courtNote: editCourtNote.trim(),
        scheduledAt,
        mode: isPlaying ? undefined : editMode,
        teamCount:
          !isPlaying && isMultiTeamMode(effectiveMode) ? editTeamCount : undefined,
        benchLimit: ROOM_MODE_CONFIGS[effectiveMode].allowBench ? editBenchLimit : undefined,
      });
      onDataUpdate(next);
      setEditingRoom(null);
      onToast('房间信息已更新');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setSavingEdit(false);
    }
  };

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // 精准在房间创建满 1 分钟时刷新 now，让「长按拖动调整位置」提示准时消失
  useEffect(() => {
    const nowMs = now.getTime();
    let earliestRemaining = Number.POSITIVE_INFINITY;
    for (const room of rooms) {
      if (isDiningRoom(room)) continue;
      const createdMs = Date.parse(room.createdAt);
      if (!Number.isFinite(createdMs)) continue;
      const remaining = createdMs + 60_000 - nowMs;
      if (remaining > 0 && remaining < earliestRemaining) {
        earliestRemaining = remaining;
      }
    }
    if (!Number.isFinite(earliestRemaining)) return;
    const timer = window.setTimeout(() => {
      setNow(new Date());
    }, earliestRemaining + 50);
    return () => window.clearTimeout(timer);
  }, [rooms, now]);

  const handleRepositionDrop = useCallback(
    async (roomId: string, sourceUserId: string, target: RoomRepositionTarget) => {
      const room = effectiveRooms.find((r) => r.id === roomId);
      if (!room) return;
      const preview = repositionRoomMember(room, sourceUserId, target, new Date());
      if (!preview.ok) {
        onToast(preview.error);
        return;
      }
      if (preview.action === 'noop') return;

      setOptimisticRoomOverrides((prev) => ({ ...prev, [roomId]: preview.room }));
      try {
        const next = await api.repositionRoomMember(roomId, sourceUserId, target);
        onDataUpdate(next);
        setOptimisticRoomOverrides((prev) => {
          if (!(roomId in prev)) return prev;
          const copy = { ...prev };
          delete copy[roomId];
          return copy;
        });
        if (preview.action === 'swapped' && preview.swappedMember) {
          onToast(
            `已将「${preview.sourceMember.nickname}」与「${preview.swappedMember.nickname}」互换位置`,
          );
        } else if (target.kind === 'starter') {
          const teamLabel = getRoomTeamLabel(target.team, getRoomTeamCount(room));
          onToast(
            `已将「${preview.sourceMember.nickname}」移至${teamLabel} ${target.slotIndex + 1}号位`,
          );
        } else if (target.kind === 'bench_zone') {
          const sideLabel = target.side === 'red' ? '红队轮换' : '蓝队轮换';
          onToast(`已将「${preview.sourceMember.nickname}」移至${sideLabel}`);
        }
      } catch (err) {
        setOptimisticRoomOverrides((prev) => {
          if (!(roomId in prev)) return prev;
          const copy = { ...prev };
          delete copy[roomId];
          return copy;
        });
        onToast(err instanceof Error ? err.message : '调整位置失败，请稍后重试');
      }
    },
    [effectiveRooms, onDataUpdate, onToast],
  );

  const canDropOnBenchZone = useCallback(
    (roomId: string, sourceUserId: string, side: 'red' | 'blue') => {
      const room = effectiveRooms.find((r) => r.id === roomId);
      if (!room) return false;
      const check = repositionRoomMember(
        room,
        sourceUserId,
        { kind: 'bench_zone', side },
        new Date(),
      );
      return check.ok && check.action !== 'noop';
    },
    [effectiveRooms],
  );

  const { activeDrag, startCardPointerDown, shouldSuppressClick } = useRoomRosterDrag({
    onDrop: (roomId, sourceUserId, target) => {
      void handleRepositionDrop(roomId, sourceUserId, target);
    },
    canDropOnBenchZone,
  });

  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const handleFocusRoom = useCallback((roomId: string) => {
    setHighlightedRoomId(roomId);
    const el = document.getElementById(`room-card-${roomId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (highlightTimerRef.current) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedRoomId((prev) => (prev === roomId ? null : prev));
    }, 2400);
  }, []);

  useEffect(() => {
    if (!focusRoomRequest) return;
    const { roomId, openPostMatchRate } = focusRoomRequest;
    const inActive = rooms.some((r) => r.id === roomId);
    const historyIdx = roomHistory.findIndex((r) => r.id === roomId);
    if (!inActive && historyIdx === -1) {
      onToast('该约球房间已被删除');
      onFocusRoomHandled?.();
      return;
    }
    if (openPostMatchRate) {
      setHistoryOpen(false);
      setPostMatchRateRoomId(roomId);
      if (inActive) {
        let raf2 = 0;
        const raf1 = window.requestAnimationFrame(() => {
          raf2 = window.requestAnimationFrame(() => {
            handleFocusRoom(roomId);
            onFocusRoomHandled?.();
          });
        });
        return () => {
          window.cancelAnimationFrame(raf1);
          if (raf2) window.cancelAnimationFrame(raf2);
        };
      }
      onFocusRoomHandled?.();
      return;
    }
    if (inActive) {
      setHistoryOpen(false);
    } else {
      setHistoryOpen(true);
      setHistoryFilter('all');
      setHistoryQuery('');
      setHistoryVisibleLimit((prev) => Math.max(prev, historyIdx + 1));
    }
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        handleFocusRoom(roomId);
        onFocusRoomHandled?.();
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [focusRoomRequest, rooms, roomHistory, handleFocusRoom, onFocusRoomHandled, onToast]);

  const inviteTargetRoom = useMemo(() => {
    if (!inviteModalState) return null;
    const target = rooms.find((r) => r.id === inviteModalState.roomId) ?? null;
    if (!target) return null;
    const state = getRoomDisplayState(target, now);
    if (state === 'playing' || state === 'ended') return null;
    return target;
  }, [rooms, inviteModalState, now]);

  const myIncomingInvites = useMemo(() => {
    if (!currentUser) return [];
    const list: { room: MatchRoom; invite: RoomInviteRecord }[] = [];
    for (const room of rooms) {
      const state = getRoomDisplayState(room, now);
      if (state === 'playing' || state === 'ended') continue;
      for (const invite of room.invites ?? []) {
        if (invite.inviteeId === currentUser.id) {
          list.push({ room, invite });
        }
      }
    }
    return list;
  }, [rooms, currentUser, now]);

  const openCreateModal = useCallback(() => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (currentUser.role === 'spectator') {
      return;
    }
    if (!canCreateDiningRoom(currentUser) && courtType === 'dining') {
      setCourtType('half');
      setMode('half_4v4');
    }
    setScheduledAtInput(getDefaultScheduleInput());
    setCreateOpen(true);
  }, [currentUser, courtType, onRequireAuth]);

  const lastHandledRecordsSeqRef = useRef(openRecordsSeq);
  useEffect(() => {
    if (openRecordsSeq > lastHandledRecordsSeqRef.current) {
      lastHandledRecordsSeqRef.current = openRecordsSeq;
      setHistoryOpen(true);
    }
  }, [openRecordsSeq]);

  const lastHandledCreateSeqRef = useRef(openCreateSeq);
  useEffect(() => {
    if (openCreateSeq > lastHandledCreateSeqRef.current) {
      lastHandledCreateSeqRef.current = openCreateSeq;
      openCreateModal();
    }
  }, [openCreateSeq, openCreateModal]);

  const handleCourtTypeSwitch = (nextType: RoomCourtType) => {
    setCourtType(nextType);
    if (nextType === 'half') {
      setMode('half_4v4');
    } else if (nextType === 'full') {
      setMode('full_5v5');
      setTeamCount(ROOM_TEAM_COUNT_DEFAULT);
      setGroupingMode('manual');
    } else {
      setMode('dining');
      setTeamCount(ROOM_TEAM_COUNT_DEFAULT);
      setGroupingMode('manual');
    }
  };

  const handleHalfModeSelect = (nextMode: RoomMode) => {
    setMode(nextMode);
    if (!isMultiTeamMode(nextMode)) {
      setTeamCount(ROOM_TEAM_COUNT_DEFAULT);
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setCreating(true);
    try {
      const parsedDate = scheduledAtInput ? new Date(scheduledAtInput) : null;
      const scheduledAt =
        parsedDate && Number.isFinite(parsedDate.getTime())
          ? parsedDate.toISOString()
          : undefined;
      const creatingDining = courtType === 'dining' || mode === 'dining';
      const effectiveTeamCount =
        !creatingDining && isMultiTeamMode(mode) ? teamCount : ROOM_TEAM_COUNT_DEFAULT;
      const effectiveGroupingMode: RoomGroupingMode | undefined =
        !creatingDining && courtType === 'half' ? groupingMode : undefined;
      const next = await api.createRoom({
        title,
        courtNote,
        mode: creatingDining ? 'dining' : mode,
        teamCount: !creatingDining && isMultiTeamMode(mode) ? effectiveTeamCount : undefined,
        benchLimit: !creatingDining && mode === 'full_5v5' ? benchLimit : 0,
        scheduledAt,
        diningCapacity: creatingDining ? diningCapacity : undefined,
        diningCostMode: creatingDining ? diningCostMode : undefined,
        groupingMode: effectiveGroupingMode,
      });
      onDataUpdate(next);
      setCreateOpen(false);
      setTitle('');
      setCourtNote('');
      setTeamCount(ROOM_TEAM_COUNT_DEFAULT);
      setGroupingMode('manual');
      onToast(
        creatingDining
          ? '约饭局已发起！仅你可发送邀请、生成专属链接与审批申请'
          : effectiveGroupingMode === 'spin'
            ? '半场转球房已创建，你已进入待分组大池！等人齐后可开启转球分组'
            : `比赛房间已创建，你已自动加入${getRoomTeamLabel('red', effectiveTeamCount)} 1 号位`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '创建失败');
    } finally {
      setCreating(false);
    }
  };

  const handleJoinBallSpinPool = async (roomId: string) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setBusyRoomId(roomId);
    try {
      const next = await api.joinBallSpinPool(roomId);
      onDataUpdate(next);
      onToast('已加入待分组大池，等待线上转球分队');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加入待分组大池失败');
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleJoinSlot = async (
    roomId: string,
    team: RoomTeamSlot,
    slotIndex?: number,
  ) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const targetRoom = rooms.find((r) => r.id === roomId);
    const targetTeamCount = targetRoom ? getRoomTeamCount(targetRoom) : ROOM_TEAM_COUNT_DEFAULT;
    setBusyRoomId(roomId);
    try {
      const next = await api.joinRoom(roomId, team, slotIndex);
      onDataUpdate(next);
      const label = getRoomTeamLabel(team, targetTeamCount);
      onToast(`已报名进入${label}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '报名失败');
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleLeaveRoom = async (roomId: string) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const prevRoom = rooms.find((r) => r.id === roomId);
    const wasCreator = prevRoom?.creatorId === currentUser.id;
    setBusyRoomId(roomId);
    try {
      const next = await api.leaveRoom(roomId);
      onDataUpdate(next);
      const updatedRoom = next.rooms.find((r) => r.id === roomId);
      if (!updatedRoom) {
        onToast('房间已无其他球手，已自动解散');
      } else if (wasCreator && updatedRoom.creatorId !== currentUser.id) {
        onToast(`已退出房间，房主已移交给 ${updatedRoom.creatorNickname}`);
      } else {
        onToast('已退出该房间位置');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '退出失败');
    } finally {
      setBusyRoomId(null);
    }
  };

  const openKickConfirm = (room: MatchRoom, member: RoomSlotMember, teamLabel: string) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const dining = isDiningRoom(room);
    const totalSeated = dining
      ? getDiningMembers(room).length
      : getRoomAllStarterMembers(room).length + room.bench.length;
    setKickTarget({
      roomId: room.id,
      roomTitle: room.title,
      member,
      teamLabel,
      wasHost: member.userId === room.creatorId,
      remainingAfterKick: Math.max(0, totalSeated - 1),
      isDining: dining,
    });
  };

  const handleConfirmKick = async () => {
    if (!currentUser || !kickTarget) return;
    const target = kickTarget;
    setKicking(true);
    setBusyRoomId(target.roomId);
    try {
      const next = await api.kickRoomMember(target.roomId, target.member.userId);
      onDataUpdate(next);
      setKickTarget(null);
      const updatedRoom = next.rooms.find((r) => r.id === target.roomId);
      if (!updatedRoom) {
        onToast(`已将 ${target.member.nickname} 移出，房间已自动解散`);
      } else if (target.wasHost && updatedRoom.creatorId !== target.member.userId) {
        onToast(
          `已将 ${target.member.nickname} 移出房间，房主已移交给 ${updatedRoom.creatorNickname}`,
        );
      } else {
        onToast(`已将 ${target.member.nickname} 移出房间`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '移出失败');
    } finally {
      setKicking(false);
      setBusyRoomId(null);
    }
  };

  const handleToggleRoomCaptain = async (
    room: MatchRoom,
    side: 'red' | 'blue',
    member: RoomSlotMember,
  ) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const currentCaptainId = getRoomCaptainId(room, side);
    const isAlreadyCaptain = currentCaptainId === member.userId;
    const nextUserId = isAlreadyCaptain ? null : member.userId;
    const key = `${room.id}:${side}:${member.userId}`;
    setSavingCaptainKey(key);
    setBusyRoomId(room.id);
    try {
      const next = await api.setRoomCaptain(room.id, side, nextUserId);
      onDataUpdate(next);
      const sideLabel = side === 'red' ? '红队' : '蓝队';
      onToast(
        isAlreadyCaptain
          ? `已取消${sideLabel}队长`
          : `已将 ${member.nickname} 设为${sideLabel}队长`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '设置队长失败');
    } finally {
      setSavingCaptainKey(null);
      setBusyRoomId(null);
    }
  };

  const handleEndRoom = async (
    room: MatchRoom,
    score?: { scoreRed?: number | null; scoreBlue?: number | null },
  ) => {
    if (!currentUser) return;
    setBusyRoomId(room.id);
    try {
      const next = await api.updateRoomStatus(room.id, 'ended', score);
      onDataUpdate(next);
      onToast(`球局「${room.title}」已结束并归档`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '结束球局失败');
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleDeleteRoom = async (roomId: string) => {
    if (!currentUser) return;
    setBusyRoomId(roomId);
    try {
      const next = await api.deleteRoom(roomId);
      onDataUpdate(next);
      onToast('房间已删除');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    } finally {
      setBusyRoomId(null);
    }
  };

  const openInviteModal = (roomId: string, team: RoomTeamSlot) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (currentUser.role === 'spectator') {
      return;
    }
    setInviteModalState({ roomId, team });
  };

  const handleRespondInvite = async (
    roomId: string,
    invite: RoomInviteRecord,
    action: 'accept' | 'decline',
  ) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const targetRoom = rooms.find((r) => r.id === roomId);
    const targetTeamCount = targetRoom ? getRoomTeamCount(targetRoom) : ROOM_TEAM_COUNT_DEFAULT;
    setBusyRoomId(roomId);
    try {
      const next = await api.respondToRoomInvite(roomId, invite.id, action);
      onDataUpdate(next);
      const isDiningInvite = invite.targetTeam === 'dining';
      const isCollectingPoolInvite =
        !isDiningInvite &&
        Boolean(targetRoom && isHalfCourtBallSpinEligible(targetRoom) && targetRoom.ballSpin?.phase === 'collecting');
      onToast(
        action === 'accept'
          ? isDiningInvite
            ? '已接受邀请，直接入局成功'
            : isCollectingPoolInvite
              ? '已接受邀请并加入待分组大池'
              : `已接受邀请并加入${getRoomTeamLabel(invite.targetTeam, targetTeamCount)}`
          : isDiningInvite
            ? '已婉拒该约饭邀请'
            : '已婉拒该约球邀请',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '处理邀请失败');
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleCancelInvite = async (roomId: string, inviteId: string, inviteeNickname: string) => {
    if (!currentUser) return;
    setCancelingInviteIds((prev) => {
      if (prev.has(inviteId)) return prev;
      const next = new Set(prev);
      next.add(inviteId);
      return next;
    });
    try {
      const next = await api.cancelRoomInvite(roomId, inviteId);
      onDataUpdate(next);
      onToast(`已撤回对 ${inviteeNickname} 的邀请`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '撤回失败');
    } finally {
      setCancelingInviteIds((prev) => {
        if (!prev.has(inviteId)) return prev;
        const next = new Set(prev);
        next.delete(inviteId);
        return next;
      });
    }
  };

  const handleToggleDiningLock = async (room: MatchRoom) => {
    if (!currentUser) return;
    const nextLocked = !room.diningJoinLocked;
    setBusyRoomId(room.id);
    try {
      const next = await api.updateRoom(room.id, { diningJoinLocked: nextLocked });
      onDataUpdate(next);
      onToast(
        nextLocked
          ? '已锁定外部加入申请，仍可通过邀请链接入局'
          : '已开放外部加入申请（申请仍需你同意）',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '切换报名锁失败');
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleEndDining = async (room: MatchRoom) => {
    if (!currentUser) return;
    setBusyRoomId(room.id);
    try {
      const next = await api.updateRoomStatus(room.id, 'ended');
      onDataUpdate(next);
      onToast(`约饭「${room.title}」已结束并归档`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '结束饭局失败');
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleDeleteDining = async (room: MatchRoom) => {
    if (!currentUser) return;
    setBusyRoomId(room.id);
    try {
      const next = await api.deleteRoom(room.id);
      onDataUpdate(next);
      onToast(`约饭「${room.title}」已解散`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '解散饭局失败');
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleConfirmRoomAction = async () => {
    if (!pendingRoomAction) return;
    const { kind, room } = pendingRoomAction;
    if (kind === 'end' && room.mode === 'full_5v5') {
      const redRaw = endScoreRed.trim();
      const blueRaw = endScoreBlue.trim();
      if ((redRaw && !blueRaw) || (!redRaw && blueRaw)) {
        onToast('请同时填写红蓝比分，或均留空跳过');
        return;
      }
      let scorePayload: { scoreRed: number; scoreBlue: number } | undefined;
      if (redRaw && blueRaw) {
        const parsedRed = Number(redRaw);
        const parsedBlue = Number(blueRaw);
        if (
          !Number.isInteger(parsedRed) ||
          !Number.isInteger(parsedBlue) ||
          parsedRed < 0 ||
          parsedRed > 999 ||
          parsedBlue < 0 ||
          parsedBlue > 999
        ) {
          onToast('比分需为 0-999 的整数');
          return;
        }
        scorePayload = { scoreRed: parsedRed, scoreBlue: parsedBlue };
      }
      setPendingRoomAction(null);
      setEndScoreRed('');
      setEndScoreBlue('');
      await handleEndRoom(room, scorePayload);
      return;
    }
    setPendingRoomAction(null);
    if (kind === 'delete') await handleDeleteRoom(room.id);
    else if (kind === 'end') await handleEndRoom(room);
    else if (kind === 'end_dining') await handleEndDining(room);
    else await handleDeleteDining(room);
  };

  const pendingActionCopy = pendingRoomAction
    ? {
        delete: {
          title: '确认删除房间？',
          desc: '房间将被立即解散，所有成员的报名都会作废，且无法恢复。',
          confirm: '确认删除',
          danger: true,
        },
        end: {
          title: '确认结束球局？',
          desc: '球局将立即结束并归档到记录里，之后不能再调整阵容。',
          confirm: '确认结束',
          danger: false,
        },
        end_dining: {
          title: '确认结束饭局？',
          desc: '饭局将立即结束并归档到记录里，之后不能再邀请或管理成员。',
          confirm: '确认结束',
          danger: false,
        },
        delete_dining: {
          title: '确认解散饭局？',
          desc: '饭局将被立即解散，所有成员席位与邀请都会作废，且无法恢复。',
          confirm: '确认解散',
          danger: true,
        },
      }[pendingRoomAction.kind]
    : null;

  const handleDeleteRoomHistory = async (room: MatchRoom) => {
    if (!currentUser) return;
    setBusyRoomId(room.id);
    try {
      const next = await api.deleteRoomHistory(room.id);
      onDataUpdate(next);
      setConfirmDeleteHistoryId(null);
      onToast(`历史记录「${room.title}」已删除`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除历史记录失败');
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleCopyDiningInviteLink = async (
    room: MatchRoom,
    inv: RoomInviteRecord,
  ): Promise<boolean> => {
    if (!currentUser) return false;
    try {
      const { token } = await api.getDiningInviteLinkToken(room.id, inv.id);
      const url = buildDiningInviteLink(getAppShareBaseUrl(), token);
      const shareText = formatDiningInviteShareText(room, url, {
        inviteeNickname: inv.inviteeNickname,
        inviterNickname: currentUser.nickname,
      });
      const ok = await copyTextToClipboard(shareText);
      onToast(
        ok
          ? `已复制给 ${inv.inviteeNickname} 的一对一专属链接`
          : '专属邀请链接已生成，请手动复制',
      );
      return ok;
    } catch (err) {
      onToast(err instanceof Error ? err.message : '获取专属链接失败');
      return false;
    }
  };

  const handleApplyDiningJoin = async (roomId: string, note?: string): Promise<boolean> => {
    if (!currentUser) {
      onRequireAuth();
      return false;
    }
    setBusyRoomId(roomId);
    try {
      const next = await api.requestJoinDining(roomId, note);
      onDataUpdate(next);
      onToast('已提交约饭申请，等待房主同意');
      return true;
    } catch (err) {
      onToast(err instanceof Error ? err.message : '提交申请失败');
      return false;
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleWithdrawDiningRequest = async (roomId: string) => {
    if (!currentUser) return;
    setBusyRoomId(roomId);
    try {
      const next = await api.withdrawDiningJoinRequest(roomId);
      onDataUpdate(next);
      onToast('已撤回约饭加入申请');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '撤回申请失败');
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleRespondDiningJoinRequest = async (
    roomId: string,
    req: DiningJoinRequest,
    action: 'approve' | 'reject',
  ) => {
    if (!currentUser) return;
    setBusyRoomId(roomId);
    try {
      const next = await api.respondDiningJoinRequest(roomId, req.id, action);
      onDataUpdate(next);
      onToast(
        action === 'approve'
          ? `已同意 ${req.nickname} 加入约饭局`
          : `已婉拒 ${req.nickname} 的入局申请`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '审批失败');
    } finally {
      setBusyRoomId(null);
    }
  };

  const isMemberInRoom = (room: MatchRoom, userId: string | undefined): boolean => {
    if (!userId) return false;
    return getMemberRoomTeam(room, userId) !== null || isUserInBallSpinPool(room, userId);
  };

  const handleCopyPendingInviteLink = async (room: MatchRoom, inv: RoomInviteRecord) => {
    if (isDiningRoom(room)) {
      await handleCopyDiningInviteLink(room, inv);
      return;
    }
    const invitee = players.find((p) => p.id === inv.inviteeId);
    const isBallSpinCollecting =
      isHalfCourtBallSpinEligible(room) && room.ballSpin?.phase === 'collecting';
    const linkTeam = isBallSpinCollecting ? 'pool' : inv.targetTeam;
    const url = buildRoomInviteLink(getAppShareBaseUrl(), {
      roomId: room.id,
      team: linkTeam,
      inviteId: inv.id,
      inviteeAccount: invitee?.account,
    });
    const shareText = formatRoomInviteShareText(room, url, {
      team: linkTeam,
      inviteeNickname: inv.inviteeNickname,
      inviterNickname: currentUser?.nickname ?? inv.inviterNickname,
    });
    const ok = await copyTextToClipboard(shareText);
    onToast(
      ok
        ? `已复制给 ${inv.inviteeNickname} 的邀请链接`
        : '邀请链接已生成，请手动复制',
    );
  };

  return (
    <div className="px-3 pt-2.5 pb-6 space-y-3">
      <h1 className="sr-only">园区自定义约球房</h1>

      {/* Incoming Invitations For Current User */}
          {myIncomingInvites.length > 0 && (
            <section
              aria-label="收到的约球邀请"
              className="bg-white rounded-2xl border border-[#C60100]/30 p-3.5 space-y-2.5"
            >
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#C60100]">
                <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>收到 {myIncomingInvites.length} 条专属邀请</span>
              </div>
              <div className="space-y-2">
                {myIncomingInvites.map(({ room, invite }) => {
                  const diningInvite = isDiningRoom(room);
                  const isPoolInvite =
                    !diningInvite &&
                    isHalfCourtBallSpinEligible(room) &&
                    room.ballSpin?.phase === 'collecting';
                  const inviteTeamCount = diningInvite ? 0 : getRoomTeamCount(room);
                  const inviteTeamLabel = isPoolInvite
                    ? '待分组大池'
                    : getRoomTeamLabel(invite.targetTeam, inviteTeamCount);
                  const inviteTeamColorClass = isPoolInvite
                    ? 'text-[#C60100]'
                    : getRoomTeamTextColor(invite.targetTeam);
                  return (
                    <div
                      key={invite.id}
                      className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2.5 ${
                        diningInvite
                          ? 'bg-[#FFFBEB]/70 border-[#FDE68A]'
                          : 'bg-[#FAFBFD] border-[#E6E8EC]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-[#141518] leading-snug">
                          {diningInvite ? (
                            <>
                              <span className="inline-flex items-center px-1.5 py-0.5 mr-1 rounded bg-[#C60100] text-white text-[10px] font-bold">
                                约饭
                              </span>
                              {invite.inviterNickname} 专属邀请你参加「{room.title}」
                            </>
                          ) : (
                            <>
                              {invite.inviterNickname} 邀请你加入「{room.title}」
                              <span className={`${inviteTeamColorClass} ml-1`}>
                                {inviteTeamLabel}
                              </span>
                            </>
                          )}
                        </p>
                        <p className="text-[11px] text-[#6B7280] mt-0.5 truncate">
                          {diningInvite
                            ? `${DINING_COST_MODE_LABELS[room.diningCostMode ?? 'aa'] ?? 'AA 制'} · ${room.courtNote || '餐厅待定'} · 本人确认直接入局`
                            : `${ROOM_MODE_CONFIGS[room.mode].label}${
                                inviteTeamCount > ROOM_TEAM_COUNT_DEFAULT
                                  ? ` · ${inviteTeamCount}队接波`
                                  : ''
                              } · ${room.courtNote}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busyRoomId === room.id}
                          onClick={() => handleRespondInvite(room.id, invite, 'accept')}
                          aria-label={
                            diningInvite
                              ? `接受 ${invite.inviterNickname} 的约饭邀请直接入局`
                              : `接受 ${invite.inviterNickname} 的邀请加入${inviteTeamLabel}`
                          }
                          className={`min-h-[36px] px-2.5 rounded-lg text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap ${
                            diningInvite ? 'bg-[#D97706] hover:bg-[#B45309]' : 'bg-[#C60100]'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{diningInvite ? '直接入局' : '接受'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyRoomId === room.id}
                          onClick={() => handleRespondInvite(room.id, invite, 'decline')}
                          aria-label={`婉拒 ${invite.inviterNickname} 的邀请`}
                          className="min-h-[36px] px-2.5 rounded-lg border border-[#DCE0E6] bg-white text-[#6B7280] text-xs font-medium whitespace-nowrap"
                        >
                          婉拒
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Upcoming Matches Carousel (within 2 hours) */}
          <UpcomingRoomsCarousel rooms={rooms} now={now} onSelectRoom={handleFocusRoom} />

          {/* Recently Ended Basketball Matches Quick-Rate Strip */}
          {recentEndedRateableMatches.length > 0 && (
            <section
              aria-label="已结束球局赛后打分"
              className="space-y-2"
            >
              {recentEndedRateableMatches.map(({ room: endedRoom, label: endedLabel }) => {
                const hasScore =
                  endedRoom.mode === 'full_5v5' &&
                  typeof endedRoom.scoreRed === 'number' &&
                  typeof endedRoom.scoreBlue === 'number';
                const endedTeamCount = getRoomTeamCount(endedRoom);
                const endedProgress = getRoomPostMatchRatingProgress(
                  endedRoom,
                  players,
                  currentUser?.id,
                );
                return (
                  <div
                    key={endedRoom.id}
                    data-testid={`recent-ended-room-${endedRoom.id}`}
                    className="bg-white rounded-2xl border border-[#FECACA] px-3.5 py-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                            endedLabel === '昨晚结束'
                              ? 'bg-[#FEF3C7] text-[#92400E]'
                              : 'bg-[#F3F4F6] text-[#4B5563]'
                          }`}
                        >
                          {endedLabel}
                        </span>
                        <span className="text-xs font-bold text-[#141518] truncate">
                          {endedRoom.title}
                        </span>
                        {hasScore && (
                          <span className="text-[11px] font-score font-extrabold text-[#C60100] tabular-nums shrink-0">
                            红 {endedRoom.scoreRed} : {endedRoom.scoreBlue} 蓝
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#6B7280] mt-0.5 truncate">
                        {ROOM_MODE_CONFIGS[endedRoom.mode]?.label}
                        {endedTeamCount > ROOM_TEAM_COUNT_DEFAULT ? ` · ${endedTeamCount}队接波` : ''} ·{' '}
                        {endedRoom.courtNote}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        data-testid={`open-post-match-rate-${endedRoom.id}`}
                        data-track="click_postmatch_rate_open"
                        onClick={() => setPostMatchRateRoomId(endedRoom.id)}
                        className={`min-h-[34px] px-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap tabular-nums ${
                          endedProgress.completed
                            ? 'bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] hover:bg-[#DCFCE7]'
                            : 'bg-[#C60100] hover:bg-[#A00100] text-white'
                        }`}
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            endedProgress.completed ? 'fill-[#15803D]' : 'fill-white'
                          }`}
                          aria-hidden="true"
                        />
                        <span>
                          {endedProgress.completed
                            ? `已评完 ${endedProgress.rated}/${endedProgress.total}`
                            : endedProgress.rated > 0
                              ? `继续打分 ${endedProgress.rated}/${endedProgress.total}`
                              : '给球友打分'}
                        </span>
                      </button>
                      <button
                        type="button"
                        data-testid={`dismiss-recent-ended-${endedRoom.id}`}
                        onClick={() => handleDismissEndedRoom(endedRoom.id)}
                        aria-label={`移除 ${endedRoom.title} 的${endedLabel}提示`}
                        title="移除此提示"
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-[#4B5563] hover:bg-[#F3F4F6] active:scale-95 transition-colors"
                      >
                        <X className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          )}

          {/* Active Rooms List */}
          {sortedRooms.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E6E8EC] py-14 px-4 text-center">
              <Users className="w-8 h-8 text-[#9CA3AF] mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm font-semibold text-[#374151]">当前还没有约球房间</p>
              <p className="text-xs text-[#9CA3AF] mt-1">
                {isSpectator
                  ? '暂无进行中的约球或约饭房间，有新场次时会第一时间展示'
                  : '点击右上角「创建房间」开启半场或全场自定义对局'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {sortedRooms.map((room) => {
                if (isDiningRoom(room)) {
                  return (
                    <DiningRoomCard
                      key={room.id}
                      room={room}
                      currentUser={currentUser}
                      now={now}
                      isBusy={busyRoomId === room.id}
                      cancelingInviteIds={cancelingInviteIds}
                      isHighlighted={highlightedRoomId === room.id}
                      onViewActivity={onViewActivity}
                      onOpenEdit={openEditModal}
                      onOpenInvite={(roomId) => openInviteModal(roomId, 'dining')}
                      onToggleLock={handleToggleDiningLock}
                      onEndDining={(r) => setPendingRoomAction({ kind: 'end_dining', room: r })}
                      onDeleteDining={(r) => setPendingRoomAction({ kind: 'delete_dining', room: r })}
                      onLeaveDining={handleLeaveRoom}
                      onKickMember={(r, m) => openKickConfirm(r, m, '约饭席位')}
                      onCopyInviteLink={handleCopyDiningInviteLink}
                      onCancelInvite={handleCancelInvite}
                      onRespondInvite={handleRespondInvite}
                      onApplyJoin={handleApplyDiningJoin}
                      onWithdrawRequest={handleWithdrawDiningRequest}
                      onRespondJoinRequest={handleRespondDiningJoinRequest}
                      onRequireAuth={onRequireAuth}
                    />
                  );
                }
                const cfg = ROOM_MODE_CONFIGS[room.mode];
                const roomTeams = getRoomTeams(room);
                const teamCount = getRoomTeamCount(room);
                const totalStarters = getRoomTotalStarterSlots(room);
                const filledStarters = getRoomAllStarterMembers(room).length;
                const isHalfBallSpinEligible = isHalfCourtBallSpinEligible(room);
                const ballSpinPhase = room.ballSpin?.phase;
                const ballSpinPool = room.ballSpin?.pool ?? [];
                const ballSpinCount = room.ballSpin?.spinCount ?? 0;
                const inBallSpinFlow = isRoomInBallSpinCollectingOrSelf(room);
                const userInBallSpinPool = isUserInBallSpinPool(room, currentUser?.id);
                const totalHalfJoined = filledStarters + ballSpinPool.length;
                const inRoom = isMemberInRoom(room, currentUser?.id);
                const canManage = canManageRoom(currentUser, room);
                const isBusy = busyRoomId === room.id;
                const displayState = getRoomDisplayState(room, now);
                const isStarted = displayState === 'playing';
                const awaitingAutoSpinSync =
                  isHalfBallSpinEligible && isStarted && ballSpinPool.length > 0;
                const isHighlighted = highlightedRoomId === room.id;
                const canDragRoster =
                  canRepositionRoomMembers(currentUser, room, now) && !isBusy;
                const createdAtMs = Date.parse(room.createdAt);
                const showDragHint =
                  canDragRoster &&
                  !inBallSpinFlow &&
                  Number.isFinite(createdAtMs) &&
                  now.getTime() - createdAtMs < 60_000;

                const statusBadge =
                  displayState === 'playing'
                    ? {
                        label: '进行中',
                        className: 'bg-[#0F766E] text-white',
                      }
                    : displayState === 'full'
                      ? {
                          label: '已满员',
                          className: 'bg-[#C60100] text-white',
                        }
                      : {
                          label: '等待中',
                          className: 'bg-[#FFF7ED] text-[#C2410C] border border-[#FDBA74]',
                        };

                return (
                  <article
                    key={room.id}
                    id={`room-card-${room.id}`}
                    className={`scroll-mt-3 bg-white rounded-2xl border overflow-hidden transition-shadow ${
                      isHighlighted
                        ? 'border-[#C60100] ring-2 ring-[#C60100]/25'
                        : 'border-[#E6E8EC]'
                    }`}
                  >
                    {/* Room Header */}
                    <div className="px-3.5 py-3 border-b border-[#F0F2F5] flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <h2 className="text-[15px] font-bold text-[#141518] truncate">
                            {room.title}
                          </h2>
                          {canManage && !isStarted && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openEditModal(room)}
                              aria-label={`编辑房间 ${room.title}`}
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md border border-[#E6E8EC] bg-[#FAFBFD] hover:border-[#C60100] hover:text-[#C60100] text-[11px] font-medium text-[#4B5563] shrink-0 transition-colors"
                            >
                              <Pencil className="w-3 h-3" aria-hidden="true" />
                              <span>编辑</span>
                            </button>
                          )}
                          {canManageRoomCaptain(currentUser, room) && (
                            <button
                              type="button"
                              data-testid={`room-captain-btn-${room.id}`}
                              disabled={isBusy}
                              onClick={() => setCaptainModalRoomId(room.id)}
                              aria-label={`设置 ${room.title} 红蓝队队长`}
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md border border-[#E6E8EC] bg-[#FAFBFD] hover:border-[#C60100] hover:text-[#C60100] text-[11px] font-medium text-[#4B5563] shrink-0 transition-colors"
                            >
                              <Shield className="w-3 h-3 text-[#C60100]" aria-hidden="true" />
                              <span>设队长</span>
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums truncate">
                          {cfg.label}
                          {teamCount > ROOM_TEAM_COUNT_DEFAULT ? ` · ${teamCount}队接波` : ''}
                          {room.benchLimit > 0 ? ` · 轮换${room.bench.length}/${room.benchLimit}` : ''} ·{' '}
                          {room.courtNote}
                        </p>
                        <p className="text-[11px] text-[#4B5563] mt-1 flex items-center flex-wrap gap-x-1.5 gap-y-0.5 tabular-nums">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3 text-[#C60100] shrink-0" aria-hidden="true" />
                            <span>{formatRoomSchedule(room.scheduledAt)} 开打</span>
                          </span>
                          {room.mode === 'full_5v5' &&
                            typeof room.scoreRed === 'number' &&
                            typeof room.scoreBlue === 'number' && (
                              <span className="px-1.5 py-0.5 rounded bg-[#FEF2F2] border border-[#FECACA] text-[#C60100] text-[10px] font-bold tabular-nums">
                                红 {room.scoreRed} : {room.scoreBlue} 蓝
                              </span>
                            )}
                          {isHalfBallSpinEligible &&
                            (room.ballSpin?.lastSpinMode === 'auto' ? (
                              <span
                                data-testid={`room-auto-spin-badge-${room.id}`}
                                className="px-1.5 py-0.5 rounded bg-[#FFF7ED] border border-[#FDBA74] text-[#C2410C] text-[10px] font-bold tabular-nums"
                              >
                                到点自动转球
                              </span>
                            ) : (
                              ballSpinCount > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-[#FFF7ED] border border-[#FDBA74] text-[#C2410C] text-[10px] font-bold tabular-nums">
                                  已转球 {ballSpinCount} 次
                                </span>
                              )
                            ))}
                        </p>
                      </div>

                      <div className="text-right shrink-0 flex flex-col items-end">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold leading-4 whitespace-nowrap ${statusBadge.className}`}
                        >
                          {statusBadge.label}
                        </span>
                        <p className="text-[11px] text-[#6B7280] mt-1 tabular-nums">
                          {inBallSpinFlow
                            ? `已集合 ${totalHalfJoined}/${totalStarters}`
                            : `主力 ${filledStarters}/${totalStarters}`}
                        </p>
                      </div>
                    </div>

                    {/* Multi-Team Custom Lobby Grid (2 columns per row) */}
                    <div className="p-3 bg-[#FAFBFD]">
                      {/* Half-Court Ball-Spin Strip / Self-Spin Live Banner */}
                      {isHalfBallSpinEligible && !isStarted && ballSpinPhase === 'spinning_self' && (
                        <div className="mb-2.5 px-3 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] flex items-center justify-between gap-2.5">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#C60100] flex items-center gap-1.5">
                              <Dices className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>全员自抽转球中 · 已转 {filledStarters}/{totalHalfJoined} 人</span>
                            </p>
                            <p className="text-[11px] text-[#7F1D1D] mt-0.5 truncate">
                              {userInBallSpinPool
                                ? '轮到你转球啦！点击右侧抽取你的队伍'
                                : ballSpinPool.length > 0
                                  ? `还剩 ${ballSpinPool.length} 人未转球`
                                  : '全员已转球完成'}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setBallSpinModalRoomId(room.id)}
                            className="shrink-0 min-h-[34px] px-3 rounded-lg bg-[#C60100] hover:bg-[#A00100] text-white text-xs font-bold whitespace-nowrap transition-colors"
                          >
                            {userInBallSpinPool
                              ? '立即转球'
                              : canManage && ballSpinPool.length > 0
                                ? '转球台/代转'
                                : '查看进度'}
                          </button>
                        </div>
                      )}

                      {isHalfBallSpinEligible &&
                        !isStarted &&
                        !inBallSpinFlow &&
                        (canManage || ballSpinCount > 0) && (
                          <div className="mb-2.5 px-2.5 py-1.5 rounded-xl bg-white border border-[#E6E8EC] flex items-center justify-between gap-2">
                            <span className="text-[11px] text-[#6B7280] flex items-center gap-1.5 min-w-0 truncate">
                              <Shuffle className="w-3.5 h-3.5 text-[#C60100] shrink-0" aria-hidden="true" />
                              <span className="truncate">
                                {ballSpinCount > 0
                                  ? `已完成第 ${ballSpinCount} 次线上转球分队`
                                  : '半场支持线上转球随机分队'}
                              </span>
                            </span>
                            {canManage && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setBallSpinModalRoomId(room.id)}
                                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F5F5F7] hover:bg-[#ECEEF2] active:scale-95 text-[11px] font-semibold text-[#1D1D1F] transition-all"
                              >
                                <Dices className="w-3 h-3 text-[#C60100]" aria-hidden="true" />
                                <span>{ballSpinCount > 0 ? '转球重分' : '转球分组'}</span>
                              </button>
                            )}
                          </div>
                        )}

                      {awaitingAutoSpinSync && filledStarters > 0 && (
                        <div className="mb-2.5 px-3 py-2 rounded-xl bg-[#FFF7ED] border border-[#FED7AA] text-[11px] text-[#9A3412] flex items-start gap-1.5">
                          <Dices className="w-3.5 h-3.5 text-[#C60100] shrink-0 mt-0.5" aria-hidden="true" />
                          <span className="leading-relaxed">
                            开打时间已到，正在为剩余 {ballSpinPool.length} 位球手自动补抽分队：
                            {ballSpinPool.map((m) => m.nickname).join('、')}
                          </span>
                        </div>
                      )}

                      {/* Half-Court Ball-Spin Collecting Pool (replaces empty team slots before spin or during auto-spin sync) */}
                      {isHalfBallSpinEligible &&
                      ((!isStarted && ballSpinPhase === 'collecting') ||
                        (awaitingAutoSpinSync && filledStarters === 0)) ? (
                        <div className="rounded-xl bg-white border border-[#E6E8EC] p-3 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[#1D1D1F] flex items-center gap-1.5">
                                <Dices className="w-3.5 h-3.5 text-[#C60100] shrink-0" aria-hidden="true" />
                                <span>待分组大池（{ballSpinPool.length}/{totalStarters} 人）</span>
                              </p>
                              <p className="text-[11px] text-[#6B7280] mt-0.5">
                                {awaitingAutoSpinSync
                                  ? '开打时间已到，正在自动转球分队…'
                                  : '先集合进池，支持房主一键全转或大家自抽分队'}
                              </p>
                            </div>
                            {!awaitingAutoSpinSync && !isSpectator && ballSpinPool.length < totalStarters && (
                              <button
                                type="button"
                                data-track="click_room_invite_open"
                                disabled={isBusy}
                                onClick={() => openInviteModal(room.id, 'red')}
                                aria-label={`邀请球手加入 ${room.title} 待分组大池`}
                                className="shrink-0 inline-flex items-center gap-0.5 px-2 py-1 rounded-lg bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[11px] font-semibold text-[#C60100] transition-colors disabled:opacity-45"
                              >
                                <UserPlus className="w-3 h-3" aria-hidden="true" />
                                <span>邀人</span>
                              </button>
                            )}
                          </div>

                          {ballSpinPool.length > 0 ? (
                            <div className="grid grid-cols-2 gap-2">
                              {ballSpinPool.map((member) => {
                                const isMe = member.userId === currentUser?.id;
                                const isRoomHost = member.userId === room.creatorId;
                                const canKick =
                                  !awaitingAutoSpinSync &&
                                  canKickRoomMember(
                                    currentUser,
                                    room,
                                    member.userId,
                                    now,
                                  );
                                return (
                                  <div
                                    key={`pool-${member.userId}`}
                                    className={`min-h-[46px] ${
                                      canKick ? 'px-2 gap-1.5' : 'px-2.5 gap-2'
                                    } py-1.5 rounded-xl border flex items-center ${
                                      isMe
                                        ? 'bg-[#FEF2F2]/40 border-[#FCA5A5]'
                                        : 'bg-[#FAFBFD] border-[#E6E8EC]'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => onViewActivity(member.userId)}
                                      aria-label={`查看 ${member.nickname} 的个人活动记录`}
                                      className="shrink-0 rounded-lg hover:ring-2 hover:ring-[#C60100]/35 active:scale-95 transition-all"
                                    >
                                      <PlayerAvatar
                                        nickname={member.nickname}
                                        jerseyNumber={member.jerseyNumber}
                                        avatarBg={member.avatarBg}
                                        avatarPreset={member.avatarPreset}
                                        role={member.role}
                                        size="sm"
                                      />
                                    </button>
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1 min-w-0">
                                        <p className="text-xs font-semibold text-[#141518] truncate min-w-0">
                                          {member.nickname}
                                        </p>
                                        {isRoomHost && (
                                          <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-[#FFF7ED] border border-[#FDBA74] text-[#C2410C] text-[9px] font-bold leading-none shrink-0">
                                            <Crown className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                            房主
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[10px] text-[#9CA3AF] leading-none mt-0.5">
                                        {awaitingAutoSpinSync
                                          ? isMe
                                            ? '我 · 待自动分队'
                                            : '待自动分队'
                                          : isMe
                                            ? '我 · 待转球'
                                            : '待转球'}
                                      </p>
                                    </div>
                                    {canKick && (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          openKickConfirm(room, member, '待分组大池')
                                        }
                                        aria-label={`移出 ${member.nickname}`}
                                        title={`将 ${member.nickname} 移出房间`}
                                        className="w-7 h-7 -mr-0.5 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-[#C60100] hover:bg-[#FEF2F2] active:scale-95 transition-colors shrink-0 disabled:opacity-45"
                                      >
                                        <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <p className="text-xs text-[#9CA3AF] text-center py-3">
                              大池暂无球手，点击下方按钮加入
                            </p>
                          )}

                          {!awaitingAutoSpinSync && (
                          <div className="flex items-center gap-2 pt-0.5">
                            {!isSpectator && !inRoom && ballSpinPool.length < totalStarters && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleJoinBallSpinPool(room.id)}
                                className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#C60100] hover:bg-[#A00100] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                              >
                                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>加入待分组大池</span>
                              </button>
                            )}
                            {canManage ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setBallSpinModalRoomId(room.id)}
                                className={`flex-1 min-h-[42px] px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 ${
                                  inRoom || isSpectator || ballSpinPool.length >= totalStarters
                                    ? 'bg-[#C60100] hover:bg-[#A00100] text-white'
                                    : 'bg-[#1D1D1F] hover:bg-[#111214] text-white'
                                }`}
                              >
                                <Dices className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>开始转球分组</span>
                              </button>
                            ) : (
                              inRoom && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setBallSpinModalRoomId(room.id)}
                                  className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#F5F5F7] hover:bg-[#ECEEF2] text-[#1D1D1F] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                                >
                                  <Dices className="w-3.5 h-3.5 text-[#C60100]" aria-hidden="true" />
                                  <span>进入转球台</span>
                                </button>
                              )
                            )}
                          </div>
                          )}
                        </div>
                      ) : (
                        <>
                          {showDragHint && (
                            <div
                              data-testid={`roster-drag-hint-${room.id}`}
                              className="mb-2.5 flex items-center gap-1.5 rounded-xl bg-[#FFF7ED] border border-[#FED7AA] px-2.5 py-1.5 text-[11px] font-medium text-[#9A3412]"
                            >
                              <ArrowLeftRight
                                className="w-3.5 h-3.5 text-[#EA580C] shrink-0"
                                aria-hidden="true"
                              />
                              <span>长按球手卡片可拖动调整位置或互换</span>
                            </div>
                          )}
                          <div className="grid grid-cols-2 gap-2.5">
                          {roomTeams.map((team) => {
                            const teamFilled = team.members.filter(Boolean).length;
                            const teamCaptainId =
                              room.mode === 'full_5v5' && (team.slot === 'red' || team.slot === 'blue')
                                ? getRoomCaptainId(room, team.slot)
                                : null;
                          return (
                            <div key={team.slot} className="space-y-1.5">
                              <div className="flex items-center justify-between px-1">
                                <span className={`text-xs font-bold ${team.theme.text}`}>
                                  {team.label} ({teamFilled}/{room.teamSize})
                                </span>
                                {!isStarted &&
                                  !isSpectator &&
                                  ballSpinPhase !== 'spinning_self' &&
                                  teamFilled < room.teamSize && (
                                  <button
                                    type="button"
                                    data-track="click_room_invite_open"
                                    onClick={() => openInviteModal(room.id, team.slot)}
                                    aria-label={`邀请球手加入 ${room.title} ${team.label}`}
                                    className={`text-[11px] font-semibold ${team.theme.text} hover:underline px-1 py-0.5 flex items-center gap-0.5`}
                                  >
                                    <UserPlus className="w-3 h-3" />
                                    <span>邀人</span>
                                  </button>
                                )}
                              </div>
                              {team.members.map((member, slotIdx) => {
                                const isMe = member?.userId === currentUser?.id;
                                const isRoomHost = member?.userId === room.creatorId;
                                const isCaptain = Boolean(
                                  member && teamCaptainId && member.userId === teamCaptainId,
                                );
                                if (member) {
                                  const canKick = canKickRoomMember(
                                    currentUser,
                                    room,
                                    member.userId,
                                    now,
                                  );
                                  const isDraggingThis =
                                    activeDrag?.roomId === room.id &&
                                    activeDrag.member.userId === member.userId;
                                  const slotDropKey = `starter:${team.slot}:${slotIdx}`;
                                  const isDropHovered =
                                    activeDrag?.roomId === room.id &&
                                    activeDrag.hoverKey === slotDropKey;
                                  const captainCardAccent = isCaptain
                                    ? team.slot === 'red'
                                      ? 'border-[#FCA5A5] bg-[#FFFDFD]'
                                      : 'border-[#93C5FD] bg-[#FBFDFF]'
                                    : 'border-[#E6E8EC] bg-white';
                                  return (
                                    <div
                                      key={`${team.slot}-${slotIdx}`}
                                      data-drop-room={canDragRoster ? room.id : undefined}
                                      data-drop-kind={canDragRoster ? 'starter' : undefined}
                                      data-drop-team={canDragRoster ? team.slot : undefined}
                                      data-drop-slot={canDragRoster ? slotIdx : undefined}
                                      data-drop-user={canDragRoster ? member.userId : undefined}
                                      onPointerDown={
                                        canDragRoster
                                          ? (e) =>
                                              startCardPointerDown(
                                                e,
                                                room.id,
                                                member,
                                                canDragRoster,
                                              )
                                          : undefined
                                      }
                                      onContextMenu={
                                        canDragRoster ? (e) => e.preventDefault() : undefined
                                      }
                                      className={`min-h-[46px] ${
                                        canKick ? 'px-2 gap-1.5' : 'px-2.5 gap-2'
                                      } py-1.5 rounded-xl border flex items-center transition-all ${
                                        isDraggingThis
                                          ? 'opacity-35 border-dashed border-[#C60100] bg-[#FEF2F2]/40'
                                          : isDropHovered
                                            ? 'border-[#C60100] ring-2 ring-[#C60100]/45 bg-[#FEF2F2]/70 scale-[1.01]'
                                            : isMe
                                              ? `bg-white ${team.theme.meBorder}`
                                              : captainCardAccent
                                      } ${
                                        canDragRoster
                                          ? 'cursor-grab active:cursor-grabbing select-none'
                                          : ''
                                      }`}
                                    >
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (!shouldSuppressClick()) {
                                            onViewActivity(member.userId);
                                          }
                                        }}
                                        aria-label={`查看 ${member.nickname} 的个人活动记录`}
                                        className={`shrink-0 rounded-lg hover:ring-2 ${team.theme.hoverRing} active:scale-95 transition-all`}
                                      >
                                        <PlayerAvatar
                                          nickname={member.nickname}
                                          jerseyNumber={member.jerseyNumber}
                                          avatarBg={member.avatarBg}
                                          avatarPreset={member.avatarPreset}
                                          role={member.role}
                                          size="sm"
                                        />
                                      </button>
                                      <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-1 min-w-0">
                                          <p className="text-xs font-semibold text-[#141518] truncate min-w-0">
                                            {member.nickname}
                                          </p>
                                          {isRoomHost && (
                                            <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-[#FFF7ED] border border-[#FDBA74] text-[#C2410C] text-[9px] font-bold leading-none shrink-0">
                                              <Crown className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                              房主
                                            </span>
                                          )}
                                        </div>
                                        <div className="flex items-center gap-1 mt-0.5 min-w-0">
                                          {isCaptain && (
                                            <span
                                              data-testid={`captain-tag-${team.slot}-${member.userId}`}
                                              className={`inline-flex items-center gap-0.5 px-1 py-[1.5px] rounded text-[9px] font-bold leading-none shrink-0 border ${
                                                team.slot === 'red'
                                                  ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#C60100]'
                                                  : 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]'
                                              }`}
                                            >
                                              <Shield className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                              队长
                                            </span>
                                          )}
                                          <p className="text-[10px] text-[#9CA3AF] leading-none whitespace-nowrap">
                                            {isMe ? '我' : `${slotIdx + 1}号位`}
                                          </p>
                                        </div>
                                      </div>
                                      {canKick && (
                                        <button
                                          type="button"
                                          data-no-drag="true"
                                          disabled={isBusy}
                                          onClick={() =>
                                            openKickConfirm(
                                              room,
                                              member,
                                              `${team.label} ${slotIdx + 1}号位`,
                                            )
                                          }
                                          aria-label={`移出 ${member.nickname}`}
                                          title={`将 ${member.nickname} 移出房间`}
                                          className="w-7 h-7 -mr-0.5 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-[#C60100] hover:bg-[#FEF2F2] active:scale-95 transition-colors shrink-0 disabled:opacity-45"
                                        >
                                          <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
                                        </button>
                                      )}
                                    </div>
                                  );
                                }

                                if (isStarted || ballSpinPhase === 'spinning_self') {
                                  return (
                                    <div
                                      key={`${team.slot}-locked-${slotIdx}`}
                                      className="w-full min-h-[46px] px-2.5 rounded-xl border border-dashed border-[#E6E8EC] bg-[#F8F9FB] text-[11px] font-medium text-[#9CA3AF] flex items-center justify-center"
                                    >
                                      {ballSpinPhase === 'spinning_self' ? '待转入' : '空位'}
                                    </div>
                                  );
                                }

                                if (isSpectator) {
                                  return (
                                    <button
                                      key={`${team.slot}-spectator-empty-${slotIdx}`}
                                      type="button"
                                      disabled
                                      data-testid={`spectator-disabled-slot-${team.slot}-${slotIdx}`}
                                      aria-label={`${team.label} ${slotIdx + 1}号位空位（游客不可加入）`}
                                      className="w-full min-h-[46px] px-2.5 rounded-xl border border-dashed border-[#E5E7EB] bg-[#F3F4F6]/80 text-[11px] font-medium text-[#9CA3AF] flex items-center justify-center cursor-not-allowed select-none"
                                    >
                                      空位
                                    </button>
                                  );
                                }

                                const emptyDropKey = `starter:${team.slot}:${slotIdx}`;
                                const isEmptyHovered =
                                  activeDrag?.roomId === room.id &&
                                  activeDrag.hoverKey === emptyDropKey;

                                return (
                                  <button
                                    key={`${team.slot}-empty-${slotIdx}`}
                                    type="button"
                                    disabled={isBusy}
                                    data-drop-room={canDragRoster ? room.id : undefined}
                                    data-drop-kind={canDragRoster ? 'starter' : undefined}
                                    data-drop-team={canDragRoster ? team.slot : undefined}
                                    data-drop-slot={canDragRoster ? slotIdx : undefined}
                                    onClick={() => handleJoinSlot(room.id, team.slot, slotIdx)}
                                    aria-label={`加入 ${room.title} ${team.label} ${slotIdx + 1}号位`}
                                    className={`w-full min-h-[46px] px-2.5 rounded-xl border border-dashed text-xs font-medium flex items-center justify-center gap-1 transition-all ${
                                      isEmptyHovered
                                        ? 'border-[#C60100] ring-2 ring-[#C60100]/40 bg-[#FEF2F2]/80 text-[#C60100] scale-[1.01]'
                                        : team.theme.emptySlot
                                    }`}
                                  >
                                    {isEmptyHovered ? (
                                      <span>松手移至此位置</span>
                                    ) : (
                                      <>
                                        <Plus className="w-3.5 h-3.5" />
                                        <span>
                                          加入{team.label} {slotIdx + 1}
                                        </span>
                                      </>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })}
                          </div>
                        </>
                      )}

                      {/* Full-Court 5v5 Bench Section (Red / Blue Columns) */}
                      {room.benchLimit > 0 && (() => {
                        const perTeamLimit = getPerTeamBenchLimit(room);
                        const {
                          red: redBench,
                          blue: blueBench,
                          unassigned: unassignedBench,
                        } = getBenchMembersBySide(room);
                        const totalHasSpace = room.bench.length < room.benchLimit;
                        const canJoinRedBench =
                          !isStarted && totalHasSpace && redBench.length < perTeamLimit;
                        const canJoinBlueBench =
                          !isStarted && totalHasSpace && blueBench.length < perTeamLimit;

                        const renderBenchMemberCard = (
                          sub: RoomSlotMember,
                          side: 'red' | 'blue' | 'unassigned',
                        ) => {
                          const isSubHost = sub.userId === room.creatorId;
                          const isSubCaptain =
                            room.mode === 'full_5v5' &&
                            (side === 'red' || side === 'blue') &&
                            getRoomCaptainId(room, side) === sub.userId;
                          const canKickSub = canKickRoomMember(
                            currentUser,
                            room,
                            sub.userId,
                            now,
                          );
                          const borderClass =
                            side === 'red'
                              ? 'border-[#FECACA]'
                              : side === 'blue'
                                ? 'border-[#BFDBFE]'
                                : 'border-[#E6E8EC]';
                          const kickLabel =
                            side === 'red'
                              ? '红队轮换'
                              : side === 'blue'
                                ? '蓝队轮换'
                                : '轮换席';
                          const isDraggingSub =
                            activeDrag?.roomId === room.id &&
                            activeDrag.member.userId === sub.userId;
                          const subDropKey = `bench_member:${sub.userId}`;
                          const isSubHovered =
                            activeDrag?.roomId === room.id && activeDrag.hoverKey === subDropKey;
                          return (
                            <div
                              key={sub.userId}
                              data-drop-room={canDragRoster ? room.id : undefined}
                              data-drop-kind={canDragRoster ? 'bench_member' : undefined}
                              data-drop-user={canDragRoster ? sub.userId : undefined}
                              onPointerDown={
                                canDragRoster
                                  ? (e) => startCardPointerDown(e, room.id, sub, canDragRoster)
                                  : undefined
                              }
                              onContextMenu={canDragRoster ? (e) => e.preventDefault() : undefined}
                              className={`${
                                canKickSub ? 'px-2 gap-1.5' : 'px-2.5 gap-2'
                              } py-1.5 rounded-xl border flex items-center transition-all ${
                                isDraggingSub
                                  ? 'opacity-35 border-dashed border-[#C60100] bg-[#FEF2F2]/40'
                                  : isSubHovered
                                    ? 'border-[#C60100] ring-2 ring-[#C60100]/45 bg-[#FEF2F2]/70 scale-[1.01]'
                                    : `bg-white ${borderClass}`
                              } ${
                                canDragRoster
                                  ? 'cursor-grab active:cursor-grabbing select-none'
                                  : ''
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  if (!shouldSuppressClick()) {
                                    onViewActivity(sub.userId);
                                  }
                                }}
                                aria-label={`查看 ${sub.nickname} 的个人活动记录`}
                                className="shrink-0 rounded-lg hover:ring-2 hover:ring-[#C60100]/35 active:scale-95 transition-all"
                              >
                                <PlayerAvatar
                                  nickname={sub.nickname}
                                  jerseyNumber={sub.jerseyNumber}
                                  avatarBg={sub.avatarBg}
                                  avatarPreset={sub.avatarPreset}
                                  role={sub.role}
                                  size="sm"
                                />
                              </button>
                              <div className="min-w-0 flex-1">
                                <span className="block text-xs font-medium text-[#141518] truncate">
                                  {sub.nickname}
                                </span>
                                {(isSubCaptain || isSubHost) && (
                                  <div className="mt-0.5 flex flex-wrap items-center gap-1">
                                    {isSubCaptain && (
                                      <span
                                        data-testid={`captain-tag-${side}-${sub.userId}`}
                                        className={`inline-flex items-center gap-0.5 px-1 py-[1.5px] rounded text-[9px] font-bold leading-none shrink-0 border ${
                                          side === 'red'
                                            ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#C60100]'
                                            : 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]'
                                        }`}
                                      >
                                        <Shield className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                        队长
                                      </span>
                                    )}
                                    {isSubHost && (
                                      <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-[#FFF7ED] border border-[#FDBA74] text-[#C2410C] text-[9px] font-bold leading-none shrink-0">
                                        <Crown className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                        房主
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                              {canKickSub && (
                                <button
                                  type="button"
                                  data-no-drag="true"
                                  disabled={isBusy}
                                  onClick={() => openKickConfirm(room, sub, kickLabel)}
                                  aria-label={`移出 ${sub.nickname}`}
                                  title={`将 ${sub.nickname} 移出房间`}
                                  className="w-7 h-7 -mr-0.5 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-[#C60100] hover:bg-[#FEF2F2] active:scale-95 transition-colors shrink-0 disabled:opacity-45"
                                >
                                  <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          );
                        };

                        return (
                          <div className="mt-3 pt-2.5 border-t border-[#E6E8EC] space-y-2">
                            <div className="grid grid-cols-2 gap-2.5">
                              {/* Red Bench Column */}
                              <div
                                data-drop-room={canDragRoster ? room.id : undefined}
                                data-drop-kind={canDragRoster ? 'bench_zone' : undefined}
                                data-drop-side={canDragRoster ? 'red' : undefined}
                                className={`space-y-1.5 min-w-0 rounded-xl transition-all ${
                                  activeDrag?.roomId === room.id &&
                                  activeDrag.hoverKey === 'bench_zone:red'
                                    ? 'ring-2 ring-[#C60100]/65 bg-[#FEF2F2]/60 p-1 -m-1'
                                    : ''
                                }`}
                              >
                                <div className="flex items-center justify-between px-0.5 gap-1">
                                  <div className="flex items-center gap-1 min-w-0">
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#C60100] shrink-0" />
                                    <span className="text-[11px] font-semibold text-[#B91C1C] truncate">
                                      红队轮换 ({redBench.length}/{perTeamLimit})
                                    </span>
                                  </div>
                                  {!isSpectator && canJoinRedBench && (
                                    <button
                                      type="button"
                                      data-track="click_room_invite_open"
                                      disabled={isBusy}
                                      onClick={() => openInviteModal(room.id, 'bench_red')}
                                      aria-label={`邀请球手加入 ${room.title} 红队轮换`}
                                      className="px-1.5 py-0.5 rounded-md bg-white border border-[#FECACA] text-[10px] font-medium text-[#B91C1C] hover:bg-[#FEF2F2] shrink-0"
                                    >
                                      邀轮换
                                    </button>
                                  )}
                                </div>
                                {redBench.map((sub) => renderBenchMemberCard(sub, 'red'))}
                                {canJoinRedBench ? (
                                  isSpectator ? (
                                    <button
                                      type="button"
                                      disabled
                                      data-testid="spectator-disabled-bench-red"
                                      aria-label="红队轮换空位（游客不可加入）"
                                      className="w-full min-h-[40px] px-2 rounded-xl border border-dashed border-[#E5E7EB] bg-[#F3F4F6]/80 text-[11px] font-medium text-[#9CA3AF] flex items-center justify-center cursor-not-allowed select-none"
                                    >
                                      轮换空位
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleJoinSlot(room.id, 'bench_red')}
                                      aria-label={`加入 ${room.title} 红队轮换`}
                                      className="w-full min-h-[40px] px-2 rounded-xl border border-dashed border-[#FCA5A5] bg-[#FEF2F2]/45 hover:bg-[#FEF2F2] text-xs font-medium text-[#B91C1C] flex items-center justify-center gap-1 transition-colors"
                                    >
                                      <Plus className="w-3.5 h-3.5 shrink-0" />
                                      <span>红队轮换</span>
                                    </button>
                                  )
                                ) : (
                                  redBench.length === 0 && (
                                    <p className="text-[11px] text-[#9CA3AF] px-1 py-1.5">
                                      暂无红队轮换
                                    </p>
                                  )
                                )}
                              </div>

                              {/* Blue Bench Column */}
                              <div
                                data-drop-room={canDragRoster ? room.id : undefined}
                                data-drop-kind={canDragRoster ? 'bench_zone' : undefined}
                                data-drop-side={canDragRoster ? 'blue' : undefined}
                                className={`space-y-1.5 min-w-0 rounded-xl transition-all ${
                                  activeDrag?.roomId === room.id &&
                                  activeDrag.hoverKey === 'bench_zone:blue'
                                    ? 'ring-2 ring-[#1D4ED8]/65 bg-[#EFF6FF]/65 p-1 -m-1'
                                    : ''
                                }`}
                              >
                                <div className="flex items-center justify-between px-0.5 gap-1">
                                  <div className="flex items-center gap-1 min-w-0">
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#1D4ED8] shrink-0" />
                                    <span className="text-[11px] font-semibold text-[#1D4ED8] truncate">
                                      蓝队轮换 ({blueBench.length}/{perTeamLimit})
                                    </span>
                                  </div>
                                  {!isSpectator && canJoinBlueBench && (
                                    <button
                                      type="button"
                                      data-track="click_room_invite_open"
                                      disabled={isBusy}
                                      onClick={() => openInviteModal(room.id, 'bench_blue')}
                                      aria-label={`邀请球手加入 ${room.title} 蓝队轮换`}
                                      className="px-1.5 py-0.5 rounded-md bg-white border border-[#BFDBFE] text-[10px] font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] shrink-0"
                                    >
                                      邀轮换
                                    </button>
                                  )}
                                </div>
                                {blueBench.map((sub) => renderBenchMemberCard(sub, 'blue'))}
                                {canJoinBlueBench ? (
                                  isSpectator ? (
                                    <button
                                      type="button"
                                      disabled
                                      data-testid="spectator-disabled-bench-blue"
                                      aria-label="蓝队轮换空位（游客不可加入）"
                                      className="w-full min-h-[40px] px-2 rounded-xl border border-dashed border-[#E5E7EB] bg-[#F3F4F6]/80 text-[11px] font-medium text-[#9CA3AF] flex items-center justify-center cursor-not-allowed select-none"
                                    >
                                      轮换空位
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleJoinSlot(room.id, 'bench_blue')}
                                      aria-label={`加入 ${room.title} 蓝队轮换`}
                                      className="w-full min-h-[40px] px-2 rounded-xl border border-dashed border-[#93C5FD] bg-[#EFF6FF]/45 hover:bg-[#EFF6FF] text-xs font-medium text-[#1D4ED8] flex items-center justify-center gap-1 transition-colors"
                                    >
                                      <Plus className="w-3.5 h-3.5 shrink-0" />
                                      <span>蓝队轮换</span>
                                    </button>
                                  )
                                ) : (
                                  blueBench.length === 0 && (
                                    <p className="text-[11px] text-[#9CA3AF] px-1 py-1.5">
                                      暂无蓝队轮换
                                    </p>
                                  )
                                )}
                              </div>
                            </div>

                            {unassignedBench.length > 0 && (
                              <div className="space-y-1">
                                <span className="block text-[10px] font-medium text-[#6B7280] px-0.5">
                                  未分队轮换 ({unassignedBench.length})
                                </span>
                                <div className="grid grid-cols-2 gap-1.5">
                                  {unassignedBench.map((sub) =>
                                    renderBenchMemberCard(sub, 'unassigned'),
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Pending Invites Strip inside Room (only before tip-off) */}
                      {!isStarted && (room.invites?.length ?? 0) > 0 && (
                        <div className="mt-3 pt-2.5 border-t border-[#E6E8EC] space-y-1.5">
                          <span className="block text-[11px] font-semibold text-[#6B7280] px-0.5">
                            待确认邀请（{room.invites?.length ?? 0}）
                          </span>
                          <div className="space-y-1.5">
                            {(room.invites ?? []).map((inv) => {
                              const isInvitee = currentUser?.id === inv.inviteeId;
                              const canCancel =
                                currentUser?.id === inv.inviterId || canManage;
                              return (
                                <div
                                  key={inv.id}
                                  className="px-2.5 py-1.5 rounded-xl bg-white border border-[#E6E8EC] flex items-center justify-between gap-2 text-xs"
                                >
                                  <p className="text-[#374151] truncate">
                                    <span className="font-semibold text-[#141518]">
                                      {inv.inviteeNickname}
                                    </span>
                                    <span className="text-[#9CA3AF] mx-1">受邀加入</span>
                                    <span
                                      className={`font-semibold ${
                                        ballSpinPhase === 'collecting'
                                          ? 'text-[#C60100]'
                                          : getRoomTeamTextColor(inv.targetTeam)
                                      }`}
                                    >
                                      {ballSpinPhase === 'collecting'
                                        ? '待分组大池'
                                        : getRoomTeamLabel(inv.targetTeam, teamCount)}
                                    </span>
                                  </p>

                                  {isInvitee ? (
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => handleRespondInvite(room.id, inv, 'accept')}
                                        className="px-2 py-1 rounded-md bg-[#C60100] text-white text-[11px] font-semibold"
                                      >
                                        接受
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => handleRespondInvite(room.id, inv, 'decline')}
                                        className="px-2 py-1 rounded-md border border-[#E6E8EC] text-[#6B7280] text-[11px]"
                                      >
                                        婉拒
                                      </button>
                                    </div>
                                  ) : canCancel ? (
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => handleCopyPendingInviteLink(room, inv)}
                                        aria-label={`复制给 ${inv.inviteeNickname} 的邀请链接`}
                                        className="px-2 py-1 rounded-md border border-[#C60100]/30 text-[#C60100] text-[11px] font-medium flex items-center gap-0.5"
                                      >
                                        <Link2 className="w-3 h-3" />
                                        <span>复制邀请</span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isBusy || cancelingInviteIds.has(inv.id)}
                                        onClick={() =>
                                          handleCancelInvite(room.id, inv.id, inv.inviteeNickname)
                                        }
                                        aria-label={`撤回对 ${inv.inviteeNickname} 的邀请`}
                                        className="px-2 py-1 text-[11px] text-[#6B7280] hover:text-[#B91C1C] shrink-0 disabled:opacity-45"
                                      >
                                        撤回
                                      </button>
                                    </div>
                                  ) : !isSpectator ? (
                                    <button
                                      type="button"
                                      onClick={() => handleCopyPendingInviteLink(room, inv)}
                                      aria-label={`复制给 ${inv.inviteeNickname} 的邀请链接`}
                                      className="px-2 py-1 rounded-md border border-[#E6E8EC] text-[#4B5563] text-[11px] flex items-center gap-0.5 shrink-0"
                                    >
                                      <Link2 className="w-3 h-3" />
                                      <span>复制邀请</span>
                                    </button>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Room Footer Controls */}
                    {isStarted ? (
                      canManage ? (
                        <div className="px-3.5 py-2 bg-white border-t border-[#F0F2F5] flex items-center justify-end gap-1.5 text-xs">
                          {room.mode === 'full_5v5' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openScoreEditor(room)}
                              className="min-h-[34px] px-2.5 rounded-lg border border-[#E6E8EC] bg-[#FAFBFD] hover:border-[#C60100]/40 hover:text-[#C60100] text-[#4B5563] font-medium whitespace-nowrap shrink-0"
                            >
                              {typeof room.scoreRed === 'number' && typeof room.scoreBlue === 'number'
                                ? '改比分'
                                : '记比分'}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setEndScoreRed(
                                typeof room.scoreRed === 'number' ? String(room.scoreRed) : '',
                              );
                              setEndScoreBlue(
                                typeof room.scoreBlue === 'number' ? String(room.scoreBlue) : '',
                              );
                              setPendingRoomAction({ kind: 'end', room });
                            }}
                            aria-label={`结束球局 ${room.title}`}
                            className="min-h-[34px] px-2.5 rounded-lg border border-[#CCFBF1] bg-[#F0FDFA] text-[#0F766E] hover:bg-[#CCFBF1]/60 font-medium flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>结束</span>
                          </button>
                        </div>
                      ) : null
                    ) : !isSpectator || inRoom || canManage ? (
                      <div className="px-3.5 py-2.5 bg-white border-t border-[#F0F2F5] flex items-center justify-end gap-2 text-xs">
                        <div className="flex items-center gap-1.5 shrink-0">
                          {!isSpectator && ballSpinPhase !== 'spinning_self' && (
                            <button
                              type="button"
                              data-track="click_room_invite_open"
                              disabled={isBusy}
                              onClick={() => {
                                const { red: redBench, blue: blueBench } =
                                  getBenchMembersBySide(room);
                                const perTeamLimit = getPerTeamBenchLimit(room);
                                const openStarterTeam = roomTeams.find(
                                  (t) => t.members.filter(Boolean).length < room.teamSize,
                                );
                                const defaultTeam: RoomTeamSlot = openStarterTeam
                                  ? openStarterTeam.slot
                                  : room.benchLimit > 0
                                    ? redBench.length < perTeamLimit
                                      ? 'bench_red'
                                      : blueBench.length < perTeamLimit
                                        ? 'bench_blue'
                                        : 'bench_red'
                                    : 'red';
                                openInviteModal(room.id, defaultTeam);
                              }}
                              aria-label={`邀请球手进入 ${room.title}`}
                              className="min-h-[36px] px-2.5 rounded-lg border border-[#C60100]/35 text-[#C60100] hover:bg-[#FEF2F2] font-medium flex items-center gap-1"
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                              <span>邀请</span>
                            </button>
                          )}

                          {inRoom && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleLeaveRoom(room.id)}
                              className="min-h-[36px] px-2.5 rounded-lg border border-[#E6E8EC] text-[#4B5563] hover:text-[#141518] flex items-center gap-1"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span>退出</span>
                            </button>
                          )}

                          {canManage && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setPendingRoomAction({ kind: 'delete', room })}
                                aria-label={`删除房间 ${room.title}`}
                                className="min-h-[36px] px-2 rounded-lg text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center gap-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>删除</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}

      {/* Activity Records Bottom Sheet (记录：约球与约饭) */}
      {historyOpen && (
        <BottomSheetModal
          ariaLabel="记录"
          dismissDisabled={Boolean(postMatchRateRoom || scoreModalRoom || hasDetailOverlay)}
          onClose={() => {
            setHistoryOpen(false);
            setConfirmDeleteHistoryId(null);
          }}
          zIndexClass="z-40"
          showHandle={false}
          panelClassName="w-full max-w-[460px] h-[90dvh] max-h-[90dvh] bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        >
            <div
              data-sheet-drag-zone="true"
              className="bg-white px-4 pt-2 pb-2.5 border-b border-[#E6E8EC] shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
            >
              <div
                data-sheet-handle="true"
                className="w-full pt-0.5 pb-1.5 flex justify-center cursor-grab active:cursor-grabbing touch-none select-none"
                title="向下滑动关闭"
              >
                <div className="w-10 h-1 bg-[#D8DCE2] rounded-full" />
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 shrink-0">
                  <History className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
                  <h2 className="text-base font-bold text-[#141518] whitespace-nowrap">记录</h2>
                </div>

                {/* Segmented Filter Tabs: All / Basketball / Dining */}
                <div
                  role="tablist"
                  aria-label="筛选记录类型"
                  className="flex-1 min-w-0 max-w-[230px] ml-auto grid grid-cols-3 gap-0.5 p-0.5 bg-[#F2F4F7] rounded-lg"
                >
                  {(
                    [
                      { key: 'all', label: `全部 ${historyCounts.all}` },
                      { key: 'basketball', label: `约球 ${historyCounts.basketball}` },
                      { key: 'dining', label: `约饭 ${historyCounts.dining}` },
                    ] as const
                  ).map((tab) => {
                    const active = historyFilter === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        role="tab"
                        data-testid={`records-tab-${tab.key}`}
                        aria-selected={active}
                        onClick={() => {
                          setHistoryFilter(tab.key);
                          setHistoryVisibleLimit(HISTORY_PAGE_SIZE);
                        }}
                        className={`min-h-[26px] px-1 rounded-md text-[11px] font-semibold tabular-nums whitespace-nowrap transition-colors ${
                          active
                            ? 'bg-white text-[#C60100] shadow-xs'
                            : 'text-[#6B7280] hover:text-[#141518]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {roomHistory.length > 4 && (
                <div className="relative mt-2">
                  <Search
                    className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={historyQuery}
                    onChange={(e) => {
                      setHistoryQuery(e.target.value);
                      setHistoryVisibleLimit(HISTORY_PAGE_SIZE);
                    }}
                    aria-label="搜索记录"
                    placeholder="搜索房间名、场地/餐厅或成员..."
                    className="w-full h-8 pl-8 pr-3 rounded-lg border border-[#E6E8EC] bg-[#FAFBFD] text-xs text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
                  />
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">

          {filteredHistory.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E6E8EC] py-14 px-4 text-center">
              <History className="w-8 h-8 text-[#9CA3AF] mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm font-semibold text-[#374151]">
                {historyQuery.trim()
                  ? '未找到匹配的记录'
                  : historyFilter === 'dining'
                    ? '暂无历史约饭记录'
                    : historyFilter === 'basketball'
                      ? '暂无历史约球记录'
                      : '暂无历史记录'}
              </p>
              <p className="text-xs text-[#9CA3AF] mt-1">
                {historyQuery.trim()
                  ? '请尝试更换标题、地点或成员关键词'
                  : '约球开打满 2 小时、约饭开饭满 1 小时后将自动归档到这里'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredHistory.slice(0, historyVisibleLimit).map((room) => {
                const dining = isDiningRoom(room);
                const cfg = ROOM_MODE_CONFIGS[room.mode];
                const diningMembers = dining ? getDiningMembers(room) : [];
                const historyTeams = dining ? [] : getRoomTeams(room);
                const historyTeamCount = dining ? 0 : getRoomTeamCount(room);
                const totalParticipants = dining
                  ? diningMembers.length
                  : getRoomAllStarterMembers(room).length + room.bench.length;
                const isHighlighted = highlightedRoomId === room.id;

                return (
                  <article
                    key={room.id}
                    id={`room-card-${room.id}`}
                    className={`scroll-mt-3 bg-white rounded-2xl border overflow-hidden transition-shadow ${
                      isHighlighted
                        ? 'border-[#C60100] ring-2 ring-[#C60100]/25'
                        : dining
                          ? 'border-[#F3DFB6]'
                          : 'border-[#E6E8EC]'
                    }`}
                  >
                    {/* History Header */}
                    <div className="px-3.5 py-3 border-b border-[#F0F2F5] flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {dining && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#C60100] text-white text-[10px] font-bold shrink-0">
                              <UtensilsCrossed className="w-2.5 h-2.5" aria-hidden="true" />
                              约饭
                            </span>
                          )}
                          <h2 className="text-[15px] font-bold text-[#141518] truncate">
                            {room.title}
                          </h2>
                        </div>
                        <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums truncate">
                          {dining
                            ? `${DINING_COST_MODE_LABELS[room.diningCostMode ?? 'aa'] ?? 'AA 制'} · ${room.courtNote || '餐厅待定'} · 共 ${totalParticipants} 人参加`
                            : `${cfg.label}${
                                historyTeamCount > ROOM_TEAM_COUNT_DEFAULT
                                  ? ` · ${historyTeamCount}队接波`
                                  : ''
                              } · ${room.courtNote} · 共 ${totalParticipants} 人参赛`}
                        </p>
                        <p className="text-[11px] text-[#6B7280] mt-1 flex items-center flex-wrap gap-x-1.5 gap-y-0.5 tabular-nums">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3 text-[#9CA3AF] shrink-0" aria-hidden="true" />
                            <span>
                              {formatRoomSchedule(room.startedAt ?? room.scheduledAt)}{' '}
                              {dining ? '开饭' : '开打'}
                            </span>
                          </span>
                          {room.endedAt && (
                            <span>· {formatRoomSchedule(room.endedAt)} 结束</span>
                          )}
                        </p>
                        {!dining &&
                          room.mode === 'full_5v5' &&
                          typeof room.scoreRed === 'number' &&
                          typeof room.scoreBlue === 'number' && (
                            <div className="mt-1.5">
                              <span
                                data-testid={`history-score-${room.id}`}
                                className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[#C60100] text-xs font-score font-extrabold tabular-nums"
                              >
                                红 {room.scoreRed} : {room.scoreBlue} 蓝
                              </span>
                            </div>
                          )}
                      </div>

                      <div className="text-right shrink-0 flex flex-col items-end">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold leading-4 whitespace-nowrap bg-[#F3F4F6] text-[#4B5563] border border-[#E5E7EB]">
                          已结束
                        </span>
                        <p className="text-[11px] text-[#9CA3AF] mt-1 truncate max-w-[96px]">
                          房主 {room.creatorNickname}
                        </p>
                      </div>
                    </div>

                    {/* Historical Roster Snapshot */}
                    {dining ? (
                      <div className="p-3 bg-[#FFFDF9] space-y-2">
                        <span className="block px-0.5 text-xs font-bold text-[#92400E]">
                          参加成员（{diningMembers.length}人）
                        </span>
                        <div className="grid grid-cols-2 gap-1.5">
                          {diningMembers.map((member, idx) => {
                            const isHost = member.userId === room.creatorId;
                            const isDeleted = member.userId === 'deleted';
                            const isSystemAdmin = Boolean(member.isSystemAdmin);
                            const avatarNode = isSystemAdmin ? (
                              <SuperAdminAvatar size="sm" />
                            ) : (
                              <PlayerAvatar
                                nickname={member.nickname}
                                jerseyNumber={member.jerseyNumber}
                                avatarBg={member.avatarBg}
                                avatarPreset={member.avatarPreset}
                                role={member.role}
                                size="sm"
                              />
                            );
                            if (isDeleted || isSystemAdmin) {
                              return (
                                <div
                                  key={`hist-dining-${member.userId}-${idx}`}
                                  className="min-h-[42px] px-2.5 py-1.5 rounded-xl bg-white border border-[#EDE6D8] flex items-center gap-2"
                                >
                                  {avatarNode}
                                  <div className="min-w-0 flex-1 flex items-center gap-1">
                                    <span className="text-xs font-semibold text-[#141518] truncate">
                                      {member.nickname}
                                    </span>
                                    {isHost && (
                                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#FFFBEB] border border-[#FCD34D] text-[#B45309] text-[10px] font-bold leading-none shrink-0">
                                        <Crown className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                        房主
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            }
                            return (
                              <button
                                key={`hist-dining-${member.userId}-${idx}`}
                                type="button"
                                onClick={() => onViewActivity(member.userId)}
                                aria-label={`查看 ${member.nickname} 的个人活动记录`}
                                className="w-full min-h-[42px] px-2.5 py-1.5 rounded-xl bg-white border border-[#EDE6D8] hover:border-[#D97706]/50 active:scale-[0.99] transition-all flex items-center gap-2 text-left"
                              >
                                {avatarNode}
                                <div className="min-w-0 flex-1 flex items-center gap-1">
                                  <span className="text-xs font-semibold text-[#141518] truncate">
                                    {member.nickname}
                                  </span>
                                  {isHost && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#FFFBEB] border border-[#FCD34D] text-[#B45309] text-[10px] font-bold leading-none shrink-0">
                                      <Crown className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                      房主
                                    </span>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                    <div className="p-3 bg-[#FAFBFD] space-y-2.5">
                      <div className="grid grid-cols-2 gap-2.5">
                        {historyTeams.map((team) => {
                          const teamMembers = team.members.filter(
                            (m): m is NonNullable<typeof m> => Boolean(m),
                          );
                          const histCaptainId =
                            room.mode === 'full_5v5' && (team.slot === 'red' || team.slot === 'blue')
                              ? getRoomCaptainId(room, team.slot)
                              : null;
                          return (
                            <div key={`hist-${team.slot}`} className="space-y-1.5">
                              <span className={`block px-1 text-xs font-bold ${team.theme.text}`}>
                                {team.label} ({teamMembers.length}人)
                              </span>
                              {teamMembers.length === 0 ? (
                                <p className="px-2.5 py-2 rounded-xl border border-dashed border-[#E6E8EC] text-[11px] text-[#9CA3AF] text-center">
                                  无参赛记录
                                </p>
                              ) : (
                                teamMembers.map((member, idx) => {
                                  const isHost = member.userId === room.creatorId;
                                  const isHistCaptain = Boolean(
                                    histCaptainId && member.userId === histCaptainId,
                                  );
                                  const isDeleted = member.userId === 'deleted';
                                  const captainBadge = isHistCaptain ? (
                                    <span
                                      className={`inline-flex items-center gap-0.5 px-1 py-[1.5px] rounded text-[9px] font-bold leading-none shrink-0 border ${
                                        team.slot === 'red'
                                          ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#C60100]'
                                          : 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]'
                                      }`}
                                    >
                                      <Shield className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                      队长
                                    </span>
                                  ) : null;
                                  if (isDeleted) {
                                    return (
                                      <div
                                        key={`hist-${team.slot}-${member.userId}-${idx}`}
                                        className="min-h-[42px] px-2.5 py-1.5 rounded-xl bg-white border border-[#E6E8EC] flex items-center gap-2"
                                      >
                                        <PlayerAvatar
                                          nickname={member.nickname}
                                          jerseyNumber={member.jerseyNumber}
                                          avatarBg={member.avatarBg}
                                          avatarPreset={member.avatarPreset}
                                          role={member.role}
                                          size="sm"
                                        />
                                        <div className="min-w-0 flex-1 flex flex-wrap items-center gap-1">
                                          <span className="text-xs font-semibold text-[#141518] truncate">
                                            {member.nickname}
                                          </span>
                                          {captainBadge}
                                          {isHost && (
                                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#FFF7ED] border border-[#FDBA74] text-[#C2410C] text-[10px] font-bold leading-none shrink-0">
                                              <Crown className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                              房主
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  }
                                  return (
                                    <button
                                      key={`hist-${team.slot}-${member.userId}-${idx}`}
                                      type="button"
                                      onClick={() => onViewActivity(member.userId)}
                                      aria-label={`查看 ${member.nickname} 的个人活动记录`}
                                      className={`w-full min-h-[42px] px-2.5 py-1.5 rounded-xl bg-white border border-[#E6E8EC] ${team.theme.histHoverBorder} active:scale-[0.99] transition-all flex items-center gap-2 text-left`}
                                    >
                                      <PlayerAvatar
                                        nickname={member.nickname}
                                        jerseyNumber={member.jerseyNumber}
                                        avatarBg={member.avatarBg}
                                        avatarPreset={member.avatarPreset}
                                        role={member.role}
                                        size="sm"
                                      />
                                      <div className="min-w-0 flex-1 flex flex-wrap items-center gap-1">
                                        <span className="text-xs font-semibold text-[#141518] truncate">
                                          {member.nickname}
                                        </span>
                                        {captainBadge}
                                        {isHost && (
                                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#FFF7ED] border border-[#FDBA74] text-[#C2410C] text-[10px] font-bold leading-none shrink-0">
                                            <Crown className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                            房主
                                          </span>
                                        )}
                                      </div>
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {room.bench.length > 0 && (
                        <div className="pt-2 border-t border-[#E6E8EC] space-y-1.5">
                          <span className="block text-[11px] font-semibold text-[#4B5563] px-0.5">
                            轮换席 ({room.bench.length}人)
                          </span>
                          <div className="grid grid-cols-2 gap-1.5">
                            {room.bench.map((sub, idx) => {
                              const isSubHost = sub.userId === room.creatorId;
                              const isHistSubCaptain =
                                room.mode === 'full_5v5' &&
                                (sub.benchTeam === 'red' || sub.benchTeam === 'blue') &&
                                getRoomCaptainId(room, sub.benchTeam) === sub.userId;
                              const isDeleted = sub.userId === 'deleted';
                              const benchBorder =
                                sub.benchTeam === 'red'
                                  ? 'border-[#FECACA]'
                                  : sub.benchTeam === 'blue'
                                    ? 'border-[#BFDBFE]'
                                    : 'border-[#E6E8EC]';
                              const benchBadge =
                                sub.benchTeam === 'red' ? (
                                  <span className="px-1 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] text-[9px] font-bold leading-none shrink-0">
                                    红替
                                  </span>
                                ) : sub.benchTeam === 'blue' ? (
                                  <span className="px-1 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] text-[9px] font-bold leading-none shrink-0">
                                    蓝替
                                  </span>
                                ) : null;
                              const histSubCaptainBadge = isHistSubCaptain ? (
                                <span
                                  className={`inline-flex items-center gap-0.5 px-1 py-[1.5px] rounded text-[9px] font-bold leading-none shrink-0 border ${
                                    sub.benchTeam === 'red'
                                      ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#C60100]'
                                      : 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]'
                                  }`}
                                >
                                  <Shield className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                  队长
                                </span>
                              ) : null;
                              if (isDeleted) {
                                return (
                                  <div
                                    key={`hist-bench-${sub.userId}-${idx}`}
                                    className={`px-2.5 py-1.5 rounded-xl bg-white border ${benchBorder} flex items-center gap-2`}
                                  >
                                    <PlayerAvatar
                                      nickname={sub.nickname}
                                      jerseyNumber={sub.jerseyNumber}
                                      avatarBg={sub.avatarBg}
                                      avatarPreset={sub.avatarPreset}
                                      role={sub.role}
                                      size="sm"
                                    />
                                    <div className="flex flex-wrap items-center gap-1 min-w-0 flex-1">
                                      <span className="text-xs font-medium text-[#141518] truncate">
                                        {sub.nickname}
                                      </span>
                                      {benchBadge}
                                      {histSubCaptainBadge}
                                      {isSubHost && (
                                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#FFF7ED] border border-[#FDBA74] text-[#C2410C] text-[10px] font-bold leading-none shrink-0">
                                          <Crown className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                          房主
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              }
                              return (
                                <button
                                  key={`hist-bench-${sub.userId}-${idx}`}
                                  type="button"
                                  onClick={() => onViewActivity(sub.userId)}
                                  aria-label={`查看 ${sub.nickname} 的个人活动记录`}
                                  className={`w-full px-2.5 py-1.5 rounded-xl bg-white border ${benchBorder} hover:border-[#C60100]/45 active:scale-[0.99] transition-all flex items-center gap-2 text-left`}
                                >
                                  <PlayerAvatar
                                    nickname={sub.nickname}
                                    jerseyNumber={sub.jerseyNumber}
                                    avatarBg={sub.avatarBg}
                                    avatarPreset={sub.avatarPreset}
                                    role={sub.role}
                                    size="sm"
                                  />
                                  <div className="flex flex-wrap items-center gap-1 min-w-0 flex-1">
                                    <span className="text-xs font-medium text-[#141518] truncate">
                                      {sub.nickname}
                                    </span>
                                    {benchBadge}
                                    {histSubCaptainBadge}
                                    {isSubHost && (
                                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#FFF7ED] border border-[#FDBA74] text-[#C2410C] text-[10px] font-bold leading-none shrink-0">
                                        <Crown className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                        房主
                                      </span>
                                    )}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                    )}

                    {(() => {
                      const historyRateProgress = !dining
                        ? getRoomPostMatchRatingProgress(room, players, currentUser?.id)
                        : { total: 0, rated: 0, completed: false };
                      const canRateHistoryMatch = !dining && historyRateProgress.total > 0;
                      const hasScore =
                        room.mode === 'full_5v5' &&
                        typeof room.scoreRed === 'number' &&
                        typeof room.scoreBlue === 'number';
                      const canRecordScore =
                        !dining &&
                        room.mode === 'full_5v5' &&
                        canManageRoom(currentUser, room);
                      if (!canRateHistoryMatch && !canRecordScore && !allowDeleteHistory) {
                        return null;
                      }
                      return (
                        <div className="px-3.5 py-2 bg-white border-t border-[#F0F2F5] flex items-center justify-between gap-1.5 flex-wrap text-xs">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {canRateHistoryMatch && (
                              <button
                                type="button"
                                data-testid={`history-rate-btn-${room.id}`}
                                data-track="click_postmatch_rate_open"
                                onClick={() => setPostMatchRateRoomId(room.id)}
                                className={`min-h-[34px] px-2.5 rounded-lg border font-semibold inline-flex items-center gap-1 shrink-0 tabular-nums ${
                                  historyRateProgress.completed
                                    ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D] hover:bg-[#DCFCE7]'
                                    : 'bg-[#FEF2F2] border-[#FECACA] text-[#C60100] hover:bg-[#FEE2E2]'
                                }`}
                              >
                                <Star
                                  className={`w-3.5 h-3.5 ${
                                    historyRateProgress.completed
                                      ? 'fill-[#15803D]'
                                      : 'fill-[#C60100]'
                                  }`}
                                  aria-hidden="true"
                                />
                                <span>
                                  {historyRateProgress.completed
                                    ? `已评完 ${historyRateProgress.rated}/${historyRateProgress.total}`
                                    : historyRateProgress.rated > 0
                                      ? `继续打分 ${historyRateProgress.rated}/${historyRateProgress.total}`
                                      : '给本场球友打分'}
                                </span>
                              </button>
                            )}
                            {canRecordScore && (
                              <button
                                type="button"
                                data-testid={`history-score-btn-${room.id}`}
                                onClick={() => openScoreEditor(room)}
                                className="min-h-[34px] px-2.5 rounded-lg border border-[#E6E8EC] bg-[#FAFBFD] hover:border-[#C60100]/40 hover:text-[#C60100] text-[#4B5563] font-medium shrink-0"
                              >
                                {hasScore ? '改比分' : '记比分'}
                              </button>
                            )}
                          </div>

                          {allowDeleteHistory && (
                            <div className="flex items-center gap-1.5 ml-auto">
                              {confirmDeleteHistoryId === room.id ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyRoomId === room.id}
                                    onClick={() => setConfirmDeleteHistoryId(null)}
                                    className="min-h-[34px] px-2.5 rounded-lg border border-[#E6E8EC] text-[#4B5563] hover:text-[#141518] font-medium"
                                  >
                                    取消
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyRoomId === room.id}
                                    onClick={() => handleDeleteRoomHistory(room)}
                                    aria-label={`确认删除历史记录 ${room.title}`}
                                    className="min-h-[34px] px-3 rounded-lg bg-[#C60100] hover:bg-[#A80000] text-white font-semibold flex items-center gap-1 disabled:opacity-55"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>{busyRoomId === room.id ? '删除中...' : '确认删除'}</span>
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busyRoomId === room.id}
                                  onClick={() => setConfirmDeleteHistoryId(room.id)}
                                  aria-label={`删除历史记录 ${room.title}`}
                                  className="min-h-[34px] px-2.5 rounded-lg text-[#B91C1C] hover:bg-[#FEF2F2] font-medium flex items-center gap-1 shrink-0"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>删除记录</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </article>
                );
              })}

              {filteredHistory.length > historyVisibleLimit && (
                <button
                  type="button"
                  onClick={() => setHistoryVisibleLimit((prev) => prev + HISTORY_PAGE_SIZE)}
                  className="w-full min-h-[42px] rounded-xl border border-[#E6E8EC] bg-white hover:bg-[#FAFBFD] text-xs font-semibold text-[#141518]"
                >
                  加载更多记录（剩余 {filteredHistory.length - historyVisibleLimit} 条）
                </button>
              )}
            </div>
          )}
            </div>
        </BottomSheetModal>
      )}

      {/* Create Room Bottom Sheet */}
      {createOpen && (
        <BottomSheetModal
          ariaLabel={courtType === 'dining' ? '发起约饭局' : '创建自定义比赛房间'}
          onClose={() => setCreateOpen(false)}
          panelClassName="w-full max-w-[460px] max-h-[90dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2 pb-7 shadow-2xl flex flex-col overflow-hidden no-scrollbar"
        >
          <div
            data-sheet-drag-zone="true"
            className="flex items-center justify-between mb-3 shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
          >
            <h2 className="text-lg font-bold text-[#141518]">
              {courtType === 'dining' ? '发起约饭局' : '创建比赛房间'}
            </h2>
          </div>

          <form
            onSubmit={handleCreateRoom}
            className="space-y-4 flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden touch-pan-y overscroll-contain no-scrollbar sheet-scroll-layer pb-1 [&_input]:max-w-full [&_input]:min-w-0 [&_select]:max-w-full [&_textarea]:max-w-full"
          >
            {/* Room Type Selector (Shows Dining Option Only When Authorized; Super Admin Opens Dining Directly) */}
            {(
              <div>
                <span className="block text-xs font-semibold text-[#4B5563] mb-1.5">
                  {allowCreateDining ? '房间类型 / 赛制' : '场地赛制'}
                </span>
                <div className={`grid gap-2 ${allowCreateDining ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  <button
                    type="button"
                    onClick={() => handleCourtTypeSwitch('half')}
                    className={`min-h-[44px] px-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                      courtType === 'half'
                        ? 'border-[#C60100] bg-[#FEF2F2] text-[#C60100]'
                        : 'border-[#DCE0E6] bg-white text-[#4B5563]'
                    }`}
                  >
                    {allowCreateDining ? '半场约球' : '半场（2v2 / 3v3 / 4v4）'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCourtTypeSwitch('full')}
                    className={`min-h-[44px] px-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                      courtType === 'full'
                        ? 'border-[#C60100] bg-[#FEF2F2] text-[#C60100]'
                        : 'border-[#DCE0E6] bg-white text-[#4B5563]'
                    }`}
                  >
                    {allowCreateDining ? '全场 5v5' : '全场（5v5）'}
                  </button>
                  {allowCreateDining && (
                    <button
                      type="button"
                      data-testid="create-room-type-dining"
                      onClick={() => handleCourtTypeSwitch('dining')}
                      className={`min-h-[44px] px-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors flex items-center justify-center gap-1 ${
                        courtType === 'dining'
                          ? 'border-[#C60100] bg-[#FEF2F2] text-[#C60100]'
                          : 'border-[#DCE0E6] bg-white text-[#4B5563]'
                      }`}
                    >
                      <UtensilsCrossed className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>约饭</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Sub-mode Selection */}
            {courtType === 'dining' ? (
              <>
                {/* Dining Seat Capacity */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold text-[#4B5563]">席位人数上限</span>
                    <span className="text-xs font-bold text-[#B45309] tabular-nums">
                      共 {diningCapacity} 人
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5 mb-2">
                    {DINING_CAPACITY_PRESETS.map((num) => (
                      <button
                        key={num}
                        type="button"
                        onClick={() => setDiningCapacity(num)}
                        className={`min-h-[40px] rounded-xl border text-xs font-semibold tabular-nums transition-colors ${
                          diningCapacity === num
                            ? 'border-[#D97706] bg-[#D97706] text-white'
                            : 'border-[#DCE0E6] bg-white text-[#374151]'
                        }`}
                      >
                        {num}人
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] px-3 py-1.5">
                    <span className="text-xs text-[#6B7280]">自定义微调（2-16 人）</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={diningCapacity <= DINING_MIN_CAPACITY}
                        onClick={() =>
                          setDiningCapacity((v) => Math.max(DINING_MIN_CAPACITY, v - 1))
                        }
                        aria-label="减少席位人数"
                        className="w-8 h-8 rounded-lg border border-[#DCE0E6] bg-white text-sm font-bold text-[#141518] disabled:opacity-40"
                      >
                        -
                      </button>
                      <span className="w-8 text-center text-sm font-bold text-[#141518] tabular-nums">
                        {diningCapacity}
                      </span>
                      <button
                        type="button"
                        disabled={diningCapacity >= DINING_MAX_CAPACITY}
                        onClick={() =>
                          setDiningCapacity((v) => Math.min(DINING_MAX_CAPACITY, v + 1))
                        }
                        aria-label="增加席位人数"
                        className="w-8 h-8 rounded-lg border border-[#DCE0E6] bg-white text-sm font-bold text-[#141518] disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>

                {/* Dining Cost Mode */}
                <div>
                  <span className="block text-xs font-semibold text-[#4B5563] mb-1.5">
                    消费方式
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {DINING_COST_OPTIONS.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setDiningCostMode(opt)}
                        className={`min-h-[42px] rounded-xl border text-xs font-semibold transition-colors ${
                          diningCostMode === opt
                            ? 'border-[#D97706] bg-[#FFFBEB] text-[#B45309]'
                            : 'border-[#DCE0E6] bg-white text-[#374151]'
                        }`}
                      >
                        {DINING_COST_MODE_LABELS[opt]}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : courtType === 'half' ? (
              <div className="space-y-3">
                <div>
                  <span className="block text-xs font-semibold text-[#4B5563] mb-1.5">
                    半场人数
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {HALF_MODES.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => handleHalfModeSelect(m)}
                        className={`min-h-[44px] rounded-xl border text-sm font-semibold transition-colors ${
                          mode === m
                            ? 'border-[#141518] bg-[#141518] text-white'
                            : 'border-[#DCE0E6] bg-white text-[#374151]'
                        }`}
                      >
                        {ROOM_MODE_CONFIGS[m].shortLabel}
                      </button>
                    ))}
                  </div>
                </div>

                {isMultiTeamMode(mode) && (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-semibold text-[#4B5563]">
                        队伍数量（接波）
                      </span>
                      <span className="text-xs font-bold text-[#141518] tabular-nums">
                        {teamCount === ROOM_TEAM_COUNT_DEFAULT
                          ? `2 队（红/蓝）· 共 ${ROOM_MODE_CONFIGS[mode].teamSize * 2} 人`
                          : `${teamCount} 队接波 · 共 ${ROOM_MODE_CONFIGS[mode].teamSize * teamCount} 人`}
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {ROOM_TEAM_COUNT_OPTIONS.map((count) => (
                        <button
                          key={count}
                          type="button"
                          data-testid={`create-team-count-${count}`}
                          onClick={() => setTeamCount(count)}
                          className={`min-h-[40px] rounded-xl border text-xs font-semibold tabular-nums transition-colors ${
                            teamCount === count
                              ? 'border-[#141518] bg-[#141518] text-white'
                              : 'border-[#DCE0E6] bg-white text-[#374151]'
                          }`}
                        >
                          {count}队
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <span className="block text-xs font-semibold text-[#4B5563] mb-1.5">
                    分组方式
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setGroupingMode('manual')}
                      className={`min-h-[44px] rounded-xl border text-sm font-semibold transition-colors ${
                        groupingMode === 'manual'
                          ? 'border-[#141518] bg-[#141518] text-white'
                          : 'border-[#DCE0E6] bg-white text-[#374151]'
                      }`}
                    >
                      自由选队
                    </button>
                    <button
                      type="button"
                      onClick={() => setGroupingMode('spin')}
                      className={`min-h-[44px] rounded-xl border text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                        groupingMode === 'spin'
                          ? 'border-[#C60100] bg-[#FEF2F2] text-[#C60100]'
                          : 'border-[#DCE0E6] bg-white text-[#374151]'
                      }`}
                    >
                      <Dices className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>转球分组</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-[#6B7280] mt-1">
                    {groupingMode === 'spin'
                      ? '先集合进待分组大池，支持房主一键全转或大家自抽分队'
                      : '创建后直接落座红队1号位，开打前仍可随时切换线上转球重分'}
                  </p>
                </div>
              </div>
            ) : (() => {
              const benchPerTeam = Math.floor(benchLimit / 2);
              return (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold text-[#4B5563]">
                      全场 5v5 每队轮换人数
                    </span>
                    <span className="text-xs font-bold text-[#141518] tabular-nums">
                      {benchPerTeam === 0
                        ? '不设轮换'
                        : `红/蓝各 ${benchPerTeam} 人（共 ${benchLimit} 人）`}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2 mb-2">
                    {BENCH_PER_TEAM_PRESETS.map((perTeam) => (
                      <button
                        key={perTeam}
                        type="button"
                        onClick={() => setBenchLimit(perTeam * 2)}
                        className={`min-h-[40px] rounded-xl border text-xs font-semibold tabular-nums transition-colors ${
                          benchPerTeam === perTeam
                            ? 'border-[#141518] bg-[#141518] text-white'
                            : 'border-[#DCE0E6] bg-white text-[#374151]'
                        }`}
                      >
                        {perTeam === 0 ? '无轮换' : `各${perTeam}轮换`}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] px-3 py-1.5">
                    <span className="text-xs text-[#6B7280]">
                      自定义微调（每队 {BENCH_MIN_PER_TEAM}-{BENCH_MAX_PER_TEAM} 人）
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={benchPerTeam <= BENCH_MIN_PER_TEAM}
                        onClick={() =>
                          setBenchLimit(Math.max(BENCH_MIN_PER_TEAM, benchPerTeam - 1) * 2)
                        }
                        aria-label="减少每队轮换人数"
                        className="w-8 h-8 rounded-lg border border-[#DCE0E6] bg-white text-sm font-bold text-[#141518] disabled:opacity-40"
                      >
                        -
                      </button>
                      <span className="w-8 text-center text-sm font-bold text-[#141518] tabular-nums">
                        {benchPerTeam}
                      </span>
                      <button
                        type="button"
                        disabled={benchPerTeam >= BENCH_MAX_PER_TEAM}
                        onClick={() =>
                          setBenchLimit(Math.min(BENCH_MAX_PER_TEAM, benchPerTeam + 1) * 2)
                        }
                        aria-label="增加每队轮换人数"
                        className="w-8 h-8 rounded-lg border border-[#DCE0E6] bg-white text-sm font-bold text-[#141518] disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

            <div>
              <label
                htmlFor="room-title-input"
                className="block text-xs font-semibold text-[#4B5563] mb-1.5"
              >
                {courtType === 'dining' ? '饭局标题' : '房间标题'}
              </label>
              <input
                id="room-title-input"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  courtType === 'dining'
                    ? '如：打完球去吃潮汕牛肉火锅'
                    : `如：今晚园区${ROOM_MODE_CONFIGS[mode].label}养生局`
                }
                maxLength={28}
                className={`w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:bg-white ${
                  courtType === 'dining' ? 'focus:border-[#D97706]' : 'focus:border-[#C60100]'
                }`}
              />
            </div>

            <div>
              <label
                htmlFor="room-schedule-input"
                className="block text-xs font-semibold text-[#4B5563] mb-1.5"
              >
                {courtType === 'dining' ? '预计开饭时间' : '预计开打时间'}
              </label>
              <input
                id="room-schedule-input"
                type="datetime-local"
                value={scheduledAtInput}
                onChange={(e) => setScheduledAtInput(e.target.value)}
                className={`w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:bg-white ${
                  courtType === 'dining' ? 'focus:border-[#D97706]' : 'focus:border-[#C60100]'
                }`}
              />
              <p className="text-[11px] text-[#6B7280] mt-1">
                {courtType === 'dining'
                  ? '房主可随时编辑时间、餐厅与席位上限，或提前结束/解散饭局'
                  : '到达预计开打时间后，房间将自动切换为「进行中」'}
              </p>
            </div>

            <div>
              <label
                htmlFor="room-court-input"
                className="block text-xs font-semibold text-[#4B5563] mb-1.5"
              >
                {courtType === 'dining' ? '餐厅 / 聚餐地点' : '场地备注'}
              </label>
              <input
                id="room-court-input"
                type="text"
                value={courtNote}
                onChange={(e) => setCourtNote(e.target.value)}
                placeholder={
                  courtType === 'dining'
                    ? '如：园区南门潮汕牛肉火锅 / 大排档'
                    : '如：东区1号场 / 灯光全开'
                }
                maxLength={32}
                className={`w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:bg-white ${
                  courtType === 'dining' ? 'focus:border-[#D97706]' : 'focus:border-[#C60100]'
                }`}
              />
            </div>

            <button
              type="submit"
              disabled={creating}
              className={`w-full h-12 rounded-xl text-white text-sm font-semibold disabled:opacity-60 ${
                courtType === 'dining'
                  ? 'bg-[#D97706] hover:bg-[#B45309]'
                  : 'bg-[#C60100] hover:bg-[#A00100]'
              }`}
            >
              {creating
                ? '创建中...'
                : courtType === 'dining'
                  ? '确认发起约饭局'
                  : courtType === 'half' && groupingMode === 'spin'
                    ? '确认创建并进入待分组大池'
                    : `确认创建并占座${getRoomTeamLabel('red', isMultiTeamMode(mode) ? teamCount : ROOM_TEAM_COUNT_DEFAULT)}1号位`}
            </button>
          </form>
        </BottomSheetModal>
      )}

      {/* Edit Room Bottom Sheet (Host Only) */}
      {liveEditingRoom && (() => {
        if (isDiningRoom(liveEditingRoom)) {
          const currentJoinedCount = getDiningMembers(liveEditingRoom).length;
          const minCap = Math.max(DINING_MIN_CAPACITY, currentJoinedCount);
          return (
            <BottomSheetModal
              ariaLabel="编辑约饭局信息"
              onClose={() => setEditingRoom(null)}
              panelClassName="w-full max-w-[460px] max-h-[88dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2 pb-7 shadow-2xl flex flex-col overflow-hidden"
            >
              <div
                data-sheet-drag-zone="true"
                className="flex items-center justify-between mb-3 shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
              >
                <div className="flex items-center gap-1.5">
                  <UtensilsCrossed className="w-4 h-4 text-[#D97706]" aria-hidden="true" />
                  <h2 className="text-lg font-bold text-[#141518]">编辑约饭局信息</h2>
                </div>
              </div>

              <form
                onSubmit={handleUpdateRoom}
                className="space-y-4 flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden touch-pan-y overscroll-contain sheet-scroll-layer pr-0.5 pb-1"
              >
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold text-[#4B5563]">席位人数上限</span>
                    <span className="text-xs font-bold text-[#B45309] tabular-nums">
                      共 {editDiningCapacity} 人（已入局 {currentJoinedCount} 人）
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] px-3 py-2">
                    <span className="text-xs text-[#6B7280]">
                      可调范围 {minCap}-{DINING_MAX_CAPACITY} 人
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={editDiningCapacity <= minCap}
                        onClick={() => setEditDiningCapacity((v) => Math.max(minCap, v - 1))}
                        aria-label="减少约饭人数上限"
                        className="w-8 h-8 rounded-lg border border-[#DCE0E6] bg-white text-sm font-bold text-[#141518] disabled:opacity-40"
                      >
                        -
                      </button>
                      <span className="w-8 text-center text-sm font-bold text-[#141518] tabular-nums">
                        {editDiningCapacity}
                      </span>
                      <button
                        type="button"
                        disabled={editDiningCapacity >= DINING_MAX_CAPACITY}
                        onClick={() =>
                          setEditDiningCapacity((v) => Math.min(DINING_MAX_CAPACITY, v + 1))
                        }
                        aria-label="增加约饭人数上限"
                        className="w-8 h-8 rounded-lg border border-[#DCE0E6] bg-white text-sm font-bold text-[#141518] disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-semibold text-[#4B5563] mb-1.5">
                    消费方式
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {DINING_COST_OPTIONS.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setEditDiningCostMode(opt)}
                        className={`min-h-[42px] rounded-xl border text-xs font-semibold transition-colors ${
                          editDiningCostMode === opt
                            ? 'border-[#D97706] bg-[#FFFBEB] text-[#B45309]'
                            : 'border-[#DCE0E6] bg-white text-[#374151]'
                        }`}
                      >
                        {DINING_COST_MODE_LABELS[opt]}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="edit-dining-title-input"
                    className="block text-xs font-semibold text-[#4B5563] mb-1.5"
                  >
                    饭局标题
                  </label>
                  <input
                    id="edit-dining-title-input"
                    type="text"
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    placeholder="输入饭局标题（1-28 字）"
                    maxLength={28}
                    className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#D97706] focus:bg-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="edit-dining-schedule-input"
                    className="block text-xs font-semibold text-[#4B5563] mb-1.5"
                  >
                    预计开饭时间
                  </label>
                  <input
                    id="edit-dining-schedule-input"
                    type="datetime-local"
                    required
                    value={editScheduledAt}
                    onChange={(e) => setEditScheduledAt(e.target.value)}
                    className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#D97706] focus:bg-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="edit-dining-court-input"
                    className="block text-xs font-semibold text-[#4B5563] mb-1.5"
                  >
                    餐厅 / 聚餐地点
                  </label>
                  <input
                    id="edit-dining-court-input"
                    type="text"
                    value={editCourtNote}
                    onChange={(e) => setEditCourtNote(e.target.value)}
                    placeholder="如：园区南门潮汕牛肉火锅"
                    maxLength={32}
                    className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#D97706] focus:bg-white"
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingEdit}
                  className="w-full h-12 rounded-xl bg-[#D97706] hover:bg-[#B45309] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {savingEdit ? '保存中...' : '保存约饭局修改'}
                </button>
              </form>
            </BottomSheetModal>
          );
        }

        const isPlaying = getRoomDisplayState(liveEditingRoom, now) === 'playing';
        const effectiveMode = isPlaying ? liveEditingRoom.mode : editMode;
        const effectiveCfg = ROOM_MODE_CONFIGS[effectiveMode];
        const effectiveTeamCount = effectiveCfg.allowMultiTeam
          ? isPlaying
            ? getRoomTeamCount(liveEditingRoom)
            : editTeamCount
          : ROOM_TEAM_COUNT_DEFAULT;
        const benchCount = liveEditingRoom.bench.length;
        const firstBlockedModeReason = !isPlaying
          ? ROOM_MODES.map((m) =>
              m === liveEditingRoom.mode
                ? null
                : getRoomModeChangeBlockReason(liveEditingRoom, m, now),
            ).find((reason): reason is string => Boolean(reason)) ?? null
          : null;
        const modeLimitHint = isPlaying
          ? '房间已开打，赛制已锁定不可更改'
          : benchCount > 0
            ? `轮换席已有 ${benchCount} 人，暂不可切回半场`
            : firstBlockedModeReason;
        const firstBlockedTeamCountReason =
          !isPlaying && effectiveCfg.allowMultiTeam
            ? ROOM_TEAM_COUNT_OPTIONS.map((count) =>
                getRoomTeamCountChangeBlockReason(liveEditingRoom, count, effectiveMode, now),
              ).find((reason): reason is string => Boolean(reason)) ?? null
            : null;
        const pendingBenchInvites = (liveEditingRoom.invites ?? []).filter((inv) =>
          isBenchTeamSlot(inv.targetTeam),
        ).length;
        const willClearBenchInvites =
          pendingBenchInvites > 0 && (!effectiveCfg.allowBench || editBenchLimit === 0);
        const pendingTrimmedTeamInvites = (liveEditingRoom.invites ?? []).filter(
          (inv) =>
            isStarterTeamSlot(inv.targetTeam) &&
            getTeamSlotIndex(inv.targetTeam) >= effectiveTeamCount,
        ).length;
        const { red: editRedBench, blue: editBlueBench } =
          getBenchMembersBySide(liveEditingRoom);
        const minBenchPerTeam = Math.max(
          BENCH_MIN_PER_TEAM,
          editRedBench.length,
          editBlueBench.length,
          Math.ceil(liveEditingRoom.bench.length / 2),
        );
        const editBenchPerTeam = Math.floor(editBenchLimit / 2);

        return (
          <BottomSheetModal
            ariaLabel="编辑房间信息"
            onClose={() => setEditingRoom(null)}
            panelClassName="w-full max-w-[460px] max-h-[88dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2 pb-7 shadow-2xl flex flex-col overflow-hidden"
          >
              <div
                data-sheet-drag-zone="true"
                className="flex items-center justify-between mb-3 shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
              >
                <div>
                  <h2 className="text-lg font-bold text-[#141518]">编辑房间信息</h2>
                </div>
              </div>

              <form
                onSubmit={handleUpdateRoom}
                className="space-y-4 flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden touch-pan-y overscroll-contain sheet-scroll-layer pr-0.5 pb-1"
              >
                <div>
                  <span className="block text-xs font-semibold text-[#4B5563] mb-1.5">
                    比赛赛制
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {ROOM_MODES.map((m) => {
                      const blockReason = getRoomModeChangeBlockReason(liveEditingRoom, m, now);
                      const disabled = isPlaying ? m !== liveEditingRoom.mode : blockReason !== null;
                      const selected = effectiveMode === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          disabled={disabled || isPlaying}
                          title={blockReason ?? undefined}
                          onClick={() => handleEditModeSelect(m)}
                          className={`min-h-[44px] rounded-xl border text-sm font-semibold transition-colors disabled:opacity-45 ${
                            selected
                              ? 'border-[#C60100] bg-[#FEF2F2] text-[#C60100]'
                              : 'border-[#DCE0E6] bg-white text-[#374151]'
                          }`}
                        >
                          {ROOM_MODE_CONFIGS[m].label}
                        </button>
                      );
                    })}
                  </div>
                  {modeLimitHint && (
                    <p className="text-[11px] text-[#6B7280] mt-1.5">{modeLimitHint}</p>
                  )}
                </div>

                {effectiveCfg.allowMultiTeam && (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-semibold text-[#4B5563]">
                        队伍数量（接波）
                      </span>
                      <span className="text-xs font-bold text-[#141518] tabular-nums">
                        {effectiveTeamCount === ROOM_TEAM_COUNT_DEFAULT
                          ? `2 队（红/蓝）· 共 ${effectiveCfg.teamSize * 2} 人`
                          : `${effectiveTeamCount} 队接波 · 共 ${effectiveCfg.teamSize * effectiveTeamCount} 人`}
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {ROOM_TEAM_COUNT_OPTIONS.map((count) => {
                        const blockReason = getRoomTeamCountChangeBlockReason(
                          liveEditingRoom,
                          count,
                          effectiveMode,
                          now,
                        );
                        const disabled = isPlaying
                          ? count !== getRoomTeamCount(liveEditingRoom)
                          : blockReason !== null;
                        return (
                          <button
                            key={count}
                            type="button"
                            data-testid={`edit-team-count-${count}`}
                            disabled={disabled || isPlaying}
                            title={blockReason ?? undefined}
                            onClick={() => setEditTeamCount(count)}
                            className={`min-h-[40px] rounded-xl border text-xs font-semibold tabular-nums transition-colors disabled:opacity-40 ${
                              effectiveTeamCount === count
                                ? 'border-[#141518] bg-[#141518] text-white'
                                : 'border-[#DCE0E6] bg-white text-[#374151]'
                            }`}
                          >
                            {count}队
                          </button>
                        );
                      })}
                    </div>
                    {firstBlockedTeamCountReason && (
                      <p className="text-[11px] text-[#6B7280] mt-1.5">
                        {firstBlockedTeamCountReason}
                      </p>
                    )}
                  </div>
                )}

                {effectiveCfg.allowBench && (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-semibold text-[#4B5563]">
                        全场 5v5 每队轮换上限
                      </span>
                      <span className="text-xs font-bold text-[#141518] tabular-nums">
                        {editBenchPerTeam === 0
                          ? '不设轮换'
                          : `红/蓝各 ${editBenchPerTeam} 人（共 ${editBenchLimit} 人）`}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-2 mb-2">
                      {BENCH_PER_TEAM_PRESETS.map((perTeam) => {
                        const tooSmall = perTeam < minBenchPerTeam;
                        return (
                          <button
                            key={perTeam}
                            type="button"
                            disabled={tooSmall}
                            onClick={() => setEditBenchLimit(perTeam * 2)}
                            className={`min-h-[40px] rounded-xl border text-xs font-semibold tabular-nums transition-colors disabled:opacity-40 ${
                              editBenchPerTeam === perTeam
                                ? 'border-[#141518] bg-[#141518] text-white'
                                : 'border-[#DCE0E6] bg-white text-[#374151]'
                            }`}
                          >
                            {perTeam === 0 ? '无轮换' : `各${perTeam}轮换`}
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex items-center justify-between rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] px-3 py-1.5">
                      <span className="text-xs text-[#6B7280]">
                        自定义微调（每队 {minBenchPerTeam}-{BENCH_MAX_PER_TEAM} 人）
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={editBenchPerTeam <= minBenchPerTeam}
                          onClick={() =>
                            setEditBenchLimit(Math.max(minBenchPerTeam, editBenchPerTeam - 1) * 2)
                          }
                          aria-label="减少每队轮换上限"
                          className="w-8 h-8 rounded-lg border border-[#DCE0E6] bg-white text-sm font-bold text-[#141518] disabled:opacity-40"
                        >
                          -
                        </button>
                        <span className="w-8 text-center text-sm font-bold text-[#141518] tabular-nums">
                          {editBenchPerTeam}
                        </span>
                        <button
                          type="button"
                          disabled={editBenchPerTeam >= BENCH_MAX_PER_TEAM}
                          onClick={() =>
                            setEditBenchLimit(
                              Math.min(BENCH_MAX_PER_TEAM, editBenchPerTeam + 1) * 2,
                            )
                          }
                          aria-label="增加每队轮换上限"
                          className="w-8 h-8 rounded-lg border border-[#DCE0E6] bg-white text-sm font-bold text-[#141518] disabled:opacity-40"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {willClearBenchInvites && (
                  <p className="text-[11px] text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-xl px-3 py-2">
                    保存后将自动撤回 {pendingBenchInvites} 条轮换席待确认邀请
                  </p>
                )}

                {pendingTrimmedTeamInvites > 0 && (
                  <p className="text-[11px] text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-xl px-3 py-2">
                    保存后将自动撤回 {pendingTrimmedTeamInvites} 条被裁减队伍的待确认邀请
                  </p>
                )}

                <div>
                  <label
                    htmlFor="edit-room-title-input"
                    className="block text-xs font-semibold text-[#4B5563] mb-1.5"
                  >
                    房间标题
                  </label>
                  <input
                    id="edit-room-title-input"
                    type="text"
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    placeholder="输入房间标题（1-28 字）"
                    maxLength={28}
                    className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="edit-room-schedule-input"
                    className="block text-xs font-semibold text-[#4B5563] mb-1.5"
                  >
                    预计开打时间
                  </label>
                  <input
                    id="edit-room-schedule-input"
                    type="datetime-local"
                    required
                    value={editScheduledAt}
                    onChange={(e) => setEditScheduledAt(e.target.value)}
                    className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="edit-room-court-input"
                    className="block text-xs font-semibold text-[#4B5563] mb-1.5"
                  >
                    场地备注
                  </label>
                  <input
                    id="edit-room-court-input"
                    type="text"
                    value={editCourtNote}
                    onChange={(e) => setEditCourtNote(e.target.value)}
                    placeholder="如：东区1号场 / 灯光全开"
                    maxLength={32}
                    className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingEdit || isPlaying}
                  className="w-full h-12 rounded-xl bg-[#C60100] hover:bg-[#A00100] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {isPlaying ? '房间已开打，不可修改' : savingEdit ? '保存中...' : '保存房间修改'}
                </button>
              </form>
          </BottomSheetModal>
        );
      })()}

      {/* Room Invite Bottom Sheet */}
      <RoomInviteModal
        room={inviteTargetRoom}
        initialTeam={inviteModalState?.team ?? 'red'}
        players={players}
        spectators={spectators}
        currentUser={currentUser}
        onClose={() => setInviteModalState(null)}
        onDataUpdate={onDataUpdate}
        onToast={onToast}
      />

      {/* Room Action Confirmation Bottom Sheet (start / delete / end / dissolve) */}
      {pendingRoomAction && pendingActionCopy && (
        <BottomSheetModal
          ariaLabel={pendingActionCopy.title}
          onClose={() => setPendingRoomAction(null)}
          panelClassName="w-full max-w-[420px] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2 pb-6 shadow-2xl flex flex-col overflow-hidden"
        >
          <div
            data-sheet-drag-zone="true"
            className="flex items-center justify-between mb-3 shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
          >
            <h2 className="text-base font-bold text-[#141518]">{pendingActionCopy.title}</h2>
          </div>

          <p className="text-xs text-[#6B7280] truncate">「{pendingRoomAction.room.title}」</p>
          <p className="text-sm text-[#4B5563] mt-2 leading-relaxed">{pendingActionCopy.desc}</p>

          {pendingRoomAction.kind === 'end' && pendingRoomAction.room.mode === 'full_5v5' && (
            <div className="mt-3.5 p-3 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#141518]">记录本场 5v5 比分（选填）</span>
                <span className="text-[11px] text-[#9CA3AF]">可留空跳过</span>
              </div>
              <div className="flex items-center justify-center gap-2.5">
                <label className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-[#B91C1C]">红</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={3}
                    value={endScoreRed}
                    onChange={(e) => setEndScoreRed(e.target.value.replace(/\D/g, '').slice(0, 3))}
                    placeholder="--"
                    aria-label="红队比分"
                    className="w-16 h-10 text-center rounded-xl border border-[#FCA5A5] bg-white font-score text-lg font-extrabold text-[#141518] focus:outline-none focus:border-[#C60100]"
                  />
                </label>
                <span className="font-score text-lg font-extrabold text-[#9CA3AF]">:</span>
                <label className="flex items-center gap-1.5">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={3}
                    value={endScoreBlue}
                    onChange={(e) => setEndScoreBlue(e.target.value.replace(/\D/g, '').slice(0, 3))}
                    placeholder="--"
                    aria-label="蓝队比分"
                    className="w-16 h-10 text-center rounded-xl border border-[#93C5FD] bg-white font-score text-lg font-extrabold text-[#141518] focus:outline-none focus:border-[#1D4ED8]"
                  />
                  <span className="text-xs font-bold text-[#1D4ED8]">蓝</span>
                </label>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 mt-5">
            <button
              type="button"
              onClick={() => setPendingRoomAction(null)}
              className="min-h-[44px] rounded-xl border border-[#DCE0E6] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#374151] transition-colors"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmRoomAction()}
              className={`min-h-[44px] rounded-xl text-sm font-semibold text-white transition-colors ${
                pendingActionCopy.danger
                  ? 'bg-[#C60100] hover:bg-[#A00100]'
                  : 'bg-[#141518] hover:bg-[#2A2C31]'
              }`}
            >
              {pendingActionCopy.confirm}
            </button>
          </div>
        </BottomSheetModal>
      )}

      {/* Kick Member Confirmation Bottom Sheet */}
      {kickTarget && (
        <BottomSheetModal
          ariaLabel="移出房间成员"
          onClose={() => {
            if (!kicking) setKickTarget(null);
          }}
          panelClassName="w-full max-w-[420px] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2 pb-6 shadow-2xl flex flex-col overflow-hidden"
        >
          <div
            data-sheet-drag-zone="true"
            className="flex items-center justify-between mb-3 shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
          >
            <h2 className="text-base font-bold text-[#141518]">
              {kickTarget.isDining ? '请离约饭成员' : '移出房间成员'}
            </h2>
          </div>

          <div className="rounded-2xl bg-[#FAFBFD] border border-[#E6E8EC] p-3.5 flex items-center gap-3">
            <PlayerAvatar
              nickname={kickTarget.member.nickname}
              jerseyNumber={kickTarget.member.jerseyNumber}
              avatarBg={kickTarget.member.avatarBg}
              avatarPreset={kickTarget.member.avatarPreset}
              role={kickTarget.member.role}
              size="md"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="text-sm font-bold text-[#141518] truncate">
                  {kickTarget.member.nickname}
                </p>
                {kickTarget.wasHost && (
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#FFF7ED] border border-[#FDBA74] text-[#C2410C] text-[10px] font-bold leading-none shrink-0">
                    <Crown className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                    房主
                  </span>
                )}
              </div>
              <p className="text-xs text-[#6B7280] mt-0.5 truncate">
                {kickTarget.roomTitle} · {kickTarget.teamLabel}
              </p>
            </div>
          </div>

          <p className="text-xs text-[#4B5563] mt-3 leading-relaxed">
            确认将 <span className="font-semibold text-[#141518]">{kickTarget.member.nickname}</span>{' '}
            {kickTarget.isDining
              ? '请离当前约饭局吗？请离后该席位将空出。'
              : '移出当前房间吗？移出后该位置将重新开放报名。'}
          </p>

          {!kickTarget.isDining && kickTarget.remainingAfterKick === 0 ? (
            <p className="text-[11px] text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-xl px-3 py-2 mt-2.5">
              该球手是房间内最后一位成员，移出后房间将自动解散。
            </p>
          ) : !kickTarget.isDining && kickTarget.wasHost ? (
            <p className="text-[11px] text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-xl px-3 py-2 mt-2.5">
              该球手是当前房主，移出后房主将自动顺延给最早入房的剩余成员。
            </p>
          ) : null}

          <div className="grid grid-cols-2 gap-2.5 mt-4">
            <button
              type="button"
              disabled={kicking}
              onClick={() => setKickTarget(null)}
              className="min-h-[44px] rounded-xl border border-[#DCE0E6] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#374151] transition-colors disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="button"
              disabled={kicking}
              onClick={handleConfirmKick}
              className="min-h-[44px] rounded-xl bg-[#C60100] hover:bg-[#A00100] text-sm font-semibold text-white transition-colors disabled:opacity-50"
            >
              {kicking
                ? kickTarget.isDining
                  ? '请离中...'
                  : '移出中...'
                : kickTarget.isDining
                  ? '确认请离'
                  : '确认移出'}
            </button>
          </div>
        </BottomSheetModal>
      )}

      {/* Standalone 5v5 Score Editor Modal */}
      {scoreModalRoom && (
        <BottomSheetModal
          ariaLabel="记录 5v5 比分"
          dismissDisabled={savingScore}
          zIndexClass="z-[60]"
          onClose={() => {
            if (!savingScore) setScoreModalRoom(null);
          }}
          panelClassName="w-full max-w-[400px] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2 pb-6 shadow-2xl"
        >
          <form onSubmit={handleSaveScore} className="space-y-4">
            <div>
              <h2 className="text-base font-bold text-[#141518]">记录 5v5 最终比分</h2>
              <p className="text-xs text-[#6B7280] mt-0.5 truncate">
                「{scoreModalRoom.title}」 · 留空保存可清空比分
              </p>
            </div>

            <div className="flex items-center justify-center gap-3 py-2">
              <label className="flex flex-col items-center gap-1.5">
                <span className="text-xs font-bold text-[#B91C1C]">红队</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={scoreRedInput}
                  onChange={(e) => setScoreRedInput(e.target.value.replace(/\D/g, '').slice(0, 3))}
                  placeholder="--"
                  aria-label="红队最终比分"
                  className="w-20 h-12 text-center rounded-xl border border-[#FCA5A5] bg-[#FEF2F2]/30 font-score text-2xl font-extrabold text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
                />
              </label>
              <span className="font-score text-2xl font-extrabold text-[#9CA3AF] pt-5">:</span>
              <label className="flex flex-col items-center gap-1.5">
                <span className="text-xs font-bold text-[#1D4ED8]">蓝队</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={scoreBlueInput}
                  onChange={(e) => setScoreBlueInput(e.target.value.replace(/\D/g, '').slice(0, 3))}
                  placeholder="--"
                  aria-label="蓝队最终比分"
                  className="w-20 h-12 text-center rounded-xl border border-[#93C5FD] bg-[#EFF6FF]/30 font-score text-2xl font-extrabold text-[#141518] focus:outline-none focus:border-[#1D4ED8] focus:bg-white"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={savingScore}
                onClick={() => setScoreModalRoom(null)}
                className="min-h-[44px] rounded-xl border border-[#DCE0E6] bg-white text-sm font-semibold text-[#374151]"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={savingScore}
                className="min-h-[44px] rounded-xl bg-[#C60100] hover:bg-[#A00100] text-sm font-semibold text-white disabled:opacity-60"
              >
                {savingScore ? '保存中...' : '保存比分'}
              </button>
            </div>
          </form>
        </BottomSheetModal>
      )}

      {/* 5v5 Team Captain Picker Modal (unified BottomSheetModal, no X icon) */}
      {captainModalRoom && captainModalRoom.mode === 'full_5v5' && (() => {
        const redCaptainId = getRoomCaptainId(captainModalRoom, 'red');
        const blueCaptainId = getRoomCaptainId(captainModalRoom, 'blue');
        const { red: redBench, blue: blueBench } = getBenchMembersBySide(captainModalRoom);
        const sideConfigs: Array<{
          side: 'red' | 'blue';
          label: string;
          captainId: string | null;
          members: Array<{ member: RoomSlotMember; seatLabel: string }>;
          titleColor: string;
          dotColor: string;
          activeBg: string;
          badgeClass: string;
        }> = [
          {
            side: 'red',
            label: '红队队长',
            captainId: redCaptainId,
            members: [
              ...captainModalRoom.redTeam
                .map((m, i) => (m ? { member: m, seatLabel: `${i + 1}号位` } : null))
                .filter((x): x is { member: RoomSlotMember; seatLabel: string } => Boolean(x)),
              ...redBench.map((m) => ({ member: m, seatLabel: '红队轮换' })),
            ],
            titleColor: 'text-[#C60100]',
            dotColor: 'bg-[#C60100]',
            activeBg: 'border-[#FCA5A5] bg-[#FEF2F2]/70',
            badgeClass: 'bg-[#FEF2F2] border-[#FCA5A5] text-[#C60100]',
          },
          {
            side: 'blue',
            label: '蓝队队长',
            captainId: blueCaptainId,
            members: [
              ...captainModalRoom.blueTeam
                .map((m, i) => (m ? { member: m, seatLabel: `${i + 1}号位` } : null))
                .filter((x): x is { member: RoomSlotMember; seatLabel: string } => Boolean(x)),
              ...blueBench.map((m) => ({ member: m, seatLabel: '蓝队轮换' })),
            ],
            titleColor: 'text-[#1D4ED8]',
            dotColor: 'bg-[#1D4ED8]',
            activeBg: 'border-[#93C5FD] bg-[#EFF6FF]/70',
            badgeClass: 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]',
          },
        ];

        return (
          <BottomSheetModal
            ariaLabel={`设置 ${captainModalRoom.title} 5v5 队长`}
            onClose={() => {
              if (!savingCaptainKey) setCaptainModalRoomId(null);
            }}
            dismissDisabled={Boolean(savingCaptainKey)}
            zIndexClass="z-50"
            panelClassName="w-full max-w-[440px] max-h-[82dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-3 pb-6 shadow-2xl flex flex-col overflow-hidden"
          >
            <div data-sheet-drag-zone="true" className="mb-3.5 shrink-0">
              <h3 className="text-[16px] font-bold text-[#1D1D1F] flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-[#C60100]" aria-hidden="true" />
                <span>设置 5v5 队长</span>
              </h3>
              <p className="text-[11px] text-[#86868B] mt-0.5 truncate">
                {captainModalRoom.title} · 点击球手设为本队队长，再次点击可取消
              </p>
            </div>

            <div className="flex-1 overflow-y-auto app-scroll space-y-4 pr-0.5">
              {sideConfigs.map((cfg) => (
                <div key={cfg.side} className="space-y-2">
                  <div className="flex items-center justify-between px-0.5">
                    <span className={`text-xs font-bold flex items-center gap-1.5 ${cfg.titleColor}`}>
                      <span className={`w-2 h-2 rounded-full ${cfg.dotColor}`} />
                      {cfg.label}
                    </span>
                    <span className="text-[11px] text-[#86868B]">
                      {cfg.captainId ? '已指定 1 位队长' : '未指定'}
                    </span>
                  </div>

                  {cfg.members.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#E6E8EC] bg-[#FAFBFD] py-3.5 text-center text-xs text-[#9CA3AF]">
                      暂无已入座球手
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {cfg.members.map(({ member, seatLabel }) => {
                        const isCaptain = cfg.captainId === member.userId;
                        const rowKey = `${captainModalRoom.id}:${cfg.side}:${member.userId}`;
                        const isSavingThis = savingCaptainKey === rowKey;
                        return (
                          <button
                            key={`${cfg.side}-${member.userId}`}
                            type="button"
                            disabled={Boolean(savingCaptainKey)}
                            data-testid={`captain-option-${cfg.side}-${member.userId}`}
                            aria-pressed={isCaptain}
                            onClick={() =>
                              handleToggleRoomCaptain(captainModalRoom, cfg.side, member)
                            }
                            className={`w-full px-3 py-2 rounded-xl border flex items-center gap-2.5 text-left transition-all active:scale-[0.99] disabled:opacity-60 ${
                              isCaptain
                                ? cfg.activeBg
                                : 'border-[#E6E8EC] bg-white hover:bg-[#FAFBFD]'
                            }`}
                          >
                            <PlayerAvatar
                              nickname={member.nickname}
                              jerseyNumber={member.jerseyNumber}
                              avatarBg={member.avatarBg}
                              avatarPreset={member.avatarPreset}
                              role={member.role}
                              size="sm"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-[13px] font-semibold text-[#1D1D1F] truncate">
                                {member.nickname}
                              </p>
                              <p className="text-[11px] text-[#86868B]">{seatLabel}</p>
                            </div>
                            {isSavingThis ? (
                              <span className="text-[11px] font-medium text-[#86868B] shrink-0">
                                保存中...
                              </span>
                            ) : isCaptain ? (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold shrink-0 ${cfg.badgeClass}`}
                              >
                                <Shield className="w-3 h-3" aria-hidden="true" />
                                队长
                              </span>
                            ) : (
                              <span className="text-[11px] font-medium text-[#86868B] shrink-0">
                                设为队长
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="mt-4 pt-2 border-t border-[#F0F2F5] shrink-0">
              <button
                type="button"
                disabled={Boolean(savingCaptainKey)}
                onClick={() => setCaptainModalRoomId(null)}
                className="w-full min-h-[44px] rounded-xl bg-[#F5F5F7] hover:bg-[#ECEEF2] text-sm font-semibold text-[#1D1D1F] transition-colors"
              >
                完成
              </button>
            </div>
          </BottomSheetModal>
        );
      })()}

      {/* Half-Court Online Ball-Spin Grouping Modal */}
      {ballSpinModalRoom && (
        <HalfCourtBallSpinModal
          room={ballSpinModalRoom}
          currentUser={currentUser}
          onClose={() => setBallSpinModalRoomId(null)}
          onDataUpdate={onDataUpdate}
          onToast={onToast}
          onRequireAuth={onRequireAuth}
        />
      )}

      {/* Post-Match Quick Teammate Rating Drawer */}
      <PostMatchRateSheet
        room={postMatchRateRoom}
        players={players}
        currentUser={currentUser}
        dismissDisabled={hasDetailOverlay}
        onClose={() => setPostMatchRateRoomId(null)}
        onSelectPlayer={onSelectPlayer}
        onDataUpdate={onDataUpdate}
        onToast={onToast}
        onRequireAuth={onRequireAuth}
      />

      {/* Floating Roster Drag Ghost Preview */}
      {activeDrag &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            aria-hidden="true"
            style={{
              position: 'fixed',
              left: 0,
              top: 0,
              width: `${activeDrag.cardWidth}px`,
              transform: `translate3d(${Math.round(
                activeDrag.pointerX - activeDrag.offsetX,
              )}px, ${Math.round(activeDrag.pointerY - activeDrag.offsetY)}px, 0) scale(1.04)`,
              zIndex: 70,
              pointerEvents: 'none',
            }}
            className="rounded-xl border-2 border-[#C60100] bg-white/95 shadow-2xl px-2.5 py-1.5 flex items-center gap-2"
          >
            <PlayerAvatar
              nickname={activeDrag.member.nickname}
              jerseyNumber={activeDrag.member.jerseyNumber}
              avatarBg={activeDrag.member.avatarBg}
              avatarPreset={activeDrag.member.avatarPreset}
              role={activeDrag.member.role}
              size="sm"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-[#141518] truncate">
                {activeDrag.member.nickname}
              </p>
              <p className="text-[10px] font-semibold text-[#C60100] leading-tight">
                {activeDrag.hoverMode === 'swap'
                  ? '松手互换位置'
                  : activeDrag.hoverMode === 'move'
                    ? '松手移入此位'
                    : '拖动至目标位置'}
              </p>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
