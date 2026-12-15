import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  EyeOff,
  ImagePlus,
  Lightbulb,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAutoResizeTextarea } from '../hooks/useAutoResizeTextarea';
import { useImagePickerGuard } from '../hooks/useImagePickerGuard';
import {
  useIOSAccessoryInsetRecovered,
  useSafariViewportExcludesAccessory,
  useIOSFilePickerOpened,
  useVisualViewportLock,
} from '../hooks/useVisualViewportLock';
import { api } from '../lib/api';
import { uploadCommentImageFiles } from '../lib/commentImageUpload';
import {
  composerInteractionReducer,
  createInitialComposerInteractionState,
  isComposerExpandedState,
  shouldBlockOverlayDismiss,
  type ComposerDraftContext,
} from '../lib/composerState';
import type { ShowToastFn } from '../lib/toast';
import { track, usePageView } from '../lib/track';
import { useOverlayBackGuard } from '../lib/useOverlayBackGuard';
import {
  computeComposerViewportPlacement,
  detectViewportEnvironment,
} from '../lib/visualViewport';
import { COMMENT_IMAGE_MAX_COUNT } from '../shared/commentImageRules';
import {
  getCommentInputPlaceholder,
  sampleHotCommentTags,
  type PlayerStyleTitle,
} from '../shared/hotCommentTags';
import {
  canDeleteComment,
  getRemainingReplyCount,
  selectBrightComments,
  sortPlayerComments,
  starsToHupuScore,
  type CommentSortMode,
} from '../shared/scoring';
import type {
  AiCommentAssistOption,
  AiCommentAssistResponse,
  BootstrapResponse,
  CommentImageRecord,
  CommentRecord,
  PlayerPatchResponse,
  PlayerSummary,
  PublicPlayer,
} from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';
import { CommentComposerImageStrip, CommentImageGrid } from './CommentImageGrid';
import { PlayerAvatar } from './PlayerAvatar';
import { PlayerPosterModal } from './PlayerPosterModal';
import { SingleLineQuickTagsBar } from './SingleLineQuickTagsBar';
import { getStarTierBadge, HupuInlineStarRater, PlumpStarSvg, StarDisplay } from './StarRating';

export interface CommentFocusTarget {
  commentId?: string;
  replyId?: string;
  seq: number;
}

interface PlayerDetailSheetProps {
  player: PlayerSummary;
  players: PlayerSummary[];
  comments: CommentRecord[];
  styleTitle?: PlayerStyleTitle | null;
  currentUser: PublicPlayer | null;
  currentDate: string;
  focusTarget?: CommentFocusTarget | null;
  onFocusTargetHandled?: () => void;
  onShareComment?: (player: PlayerSummary, comment: CommentRecord) => void;
  onClose: () => void;
  onRequireAuth: () => void;
  onDataUpdate: (next: BootstrapResponse) => void;
  onPlayerPatch?: (patch: PlayerPatchResponse) => void;
  onToast: ShowToastFn;
  onViewActivity: (playerId: string) => void;
  aiAvailable?: boolean;
  showAiScout?: boolean;
  showAiCommentAssist?: boolean;
  onAskAiAboutPlayer?: (player: PlayerSummary) => void;
  backLabel?: string;
}

const ASSIST_STYLE_BADGE_CLASSES: Record<AiCommentAssistOption['style'], string> = {
  夸夸: 'bg-[#FEF0F0] text-[#C60100]',
  整活: 'bg-[#FFF4E5] text-[#C25E00]',
  锐评: 'bg-[#EEF2FF] text-[#3730A3]',
};

function appendShortTagToComposer(current: string, addition: string, maxLen = 240): string {
  const cleanAddition = addition.trim();
  if (!cleanAddition) return current;
  const trimmed = current.trimEnd();
  if (!trimmed) return cleanAddition.slice(0, maxLen);
  return `${trimmed} ${cleanAddition}`.slice(0, maxLen);
}

/**
 * 顶部「海报」按钮专属画幅裁切图标（对齐参考图3的带四角裁切线的画框风景图标）
 */
const PosterFrameIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    {/* Extended crop-frame lines */}
    <path d="M5 2.5V19.5M2.5 5H19.5M19 4.5V21.5M4.5 19H21.5" />
    {/* Sun dot */}
    <circle cx="9.2" cy="9.2" r="1.4" fill="currentColor" stroke="none" />
    {/* Twin peaks inside poster frame */}
    <path d="M6.5 17.2L10.3 13.1L12.6 15.2L15.4 11.4L17.6 17.2H6.5Z" fill="currentColor" stroke="none" />
  </svg>
);

function formatHupuTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`;
  const date = new Date(ts);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${month}-${day} ${hh}:${mm}`;
}

const PlayerDetailSheetInner: React.FC<PlayerDetailSheetProps> = ({
  player,
  players,
  comments,
  styleTitle,
  currentUser,
  currentDate,
  focusTarget,
  onFocusTargetHandled,
  onShareComment,
  onClose,
  onRequireAuth,
  onDataUpdate,
  onPlayerPatch,
  onToast,
  onViewActivity,
  aiAvailable = false,
  showAiScout,
  showAiCommentAssist,
  onAskAiAboutPlayer,
  backLabel = '返回球员列表',
}) => {
  const effectiveShowAiScout = showAiScout ?? aiAvailable;
  const effectiveShowAiCommentAssist = showAiCommentAssist ?? aiAvailable;
  usePageView('sheet_player_detail', {
    pageType: 'sheet',
    props: { player_id: player.id },
  });

  const [sortBy, setSortBy] = useState<CommentSortMode>('latest');
  const [submittingRate, setSubmittingRate] = useState(false);
  const [isEntered, setIsEntered] = useState(false);
  const [posterOpen, setPosterOpen] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const detailScrollRef = useRef<HTMLDivElement | null>(null);
  const allCommentsSectionRef = useRef<HTMLElement | null>(null);
  const lastHandledFocusSeqRef = useRef<number>(0);

  // VisualViewport keyboard synchronization via direct DOM updates (zero React re-renders during scroll)
  const viewportEnv = useMemo(() => detectViewportEnvironment(), []);
  const filePickerOpened = useIOSFilePickerOpened();
  const accessoryInsetRecovered = useIOSAccessoryInsetRecovered();
  const safariViewportExcludesAccessory = useSafariViewportExcludesAccessory();
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const { isKeyboardOpen, triggerViewportSync } = useVisualViewportLock({
    backdropRef,
  });
  const composerPlacement = useMemo(
    () =>
      computeComposerViewportPlacement({
        isKeyboardOpen,
        isIOS: viewportEnv.isIOS,
        isWeChat: viewportEnv.isWeChat,
        isStandalone: viewportEnv.isStandalone,
        isIOSLiquidGlass: viewportEnv.isIOSLiquidGlass,
        isIPad: viewportEnv.isIPad,
        isMobileSafari: viewportEnv.isMobileSafari,
        filePickerOpened,
        accessoryInsetRecovered,
        safariViewportExcludesAccessory,
        restingMinPx: 8,
        keyboardMinPx: 8,
      }),
    [
      isKeyboardOpen,
      viewportEnv,
      filePickerOpened,
      accessoryInsetRecovered,
      safariViewportExcludesAccessory,
    ],
  );

  useEffect(() => {
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setIsEntered(true);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, []);

  // Sticky bottom composer state (handles both top-level comments & nested replies)
  const [composerText, setComposerText] = useState('');
  const [composerImages, setComposerImages] = useState<CommentImageRecord[]>([]);
  const [uploadingImageCount, setUploadingImageCount] = useState(0);
  const [commentAnonymous, setCommentAnonymous] = useState(false);
  const [submittingComment, setSubmittingComment] = useState(false);
  const [isComposing, setIsComposing] = useState(false);
  const [composerInteraction, dispatchComposer] = useReducer(
    composerInteractionReducer,
    undefined,
    createInitialComposerInteractionState,
  );
  const [replyTarget, setReplyTarget] = useState<{
    commentId: string;
    replyToUserId?: string;
    replyToNickname: string;
  } | null>(null);
  const [expandedThreads, setExpandedThreads] = useState<Record<string, boolean>>({});
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: 'comment' | 'reply';
    id: string;
    authorNickname: string;
    content: string;
    imageCount?: number;
    replyCount?: number;
  } | null>(null);
  const [deletingComment, setDeletingComment] = useState(false);
  const [optimisticMyStars, setOptimisticMyStars] = useState<number | null>(null);
  const [optimisticLikes, setOptimisticLikes] = useState<Record<string, boolean>>({});
  const [poppingLikeId, setPoppingLikeId] = useState<string | null>(null);
  const [dblTapBurstId, setDblTapBurstId] = useState<string | null>(null);
  const [quickTags, setQuickTags] = useState<string[]>(() =>
    sampleHotCommentTags({ count: 6, stars: player.myStars }),
  );
  const [shuffleSpin, setShuffleSpin] = useState(false);
  const [aiAssistOpen, setAiAssistOpen] = useState(false);
  const [aiAssistLoading, setAiAssistLoading] = useState(false);
  const [aiAssistError, setAiAssistError] = useState<string | null>(null);
  const [aiAssistResult, setAiAssistResult] = useState<AiCommentAssistResponse | null>(null);
  const [aiAssistKey, setAiAssistKey] = useState<string | null>(null);
  const footerRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const footerReleaseTimerRef = useRef<number | null>(null);
  const seenTagsRef = useRef<Set<string>>(new Set(quickTags));
  const aiAssistReqSeqRef = useRef(0);
  const inFlightLikesRef = useRef<Set<string>>(new Set());
  const lastTapRef = useRef<{ commentId: string; at: number; x: number; y: number } | null>(null);
  const popTimerRef = useRef<number | null>(null);
  const burstTimerRef = useRef<number | null>(null);

  const canModerateComments = canDeleteComment(currentUser);
  const isSelfCard = Boolean(currentUser && currentUser.id === player.id);

  const draftContext: ComposerDraftContext = {
    hasText: composerText.length > 0,
    imageCount: composerImages.length,
    uploadingImageCount,
    hasReplyTarget: Boolean(replyTarget),
    aiAssistOpen,
  };
  const draftContextRef = useRef<ComposerDraftContext>(draftContext);
  draftContextRef.current = draftContext;

  const isComposerExpanded = isComposerExpandedState(composerInteraction, draftContext);

  const dismissBlockedRef = useRef(false);
  dismissBlockedRef.current = shouldBlockOverlayDismiss(composerInteraction, {
    submitting: submittingComment,
    uploadingImageCount,
  });
  useOverlayBackGuard(true, onClose, () => !dismissBlockedRef.current);

  const handleImagePickStart = useCallback(() => {
    dispatchComposer({ type: 'IMAGE_PICK_START' });
  }, []);
  // Dismiss any iOS auto-restored keyboard right after the photo picker closes so the user gets
  // a clean view of their attached thumbnail before choosing to send or type; when they tap to
  // type next, `markIOSFilePickerOpened` keeps the composer lifted above the (^ v ✓) bar.
  const dismissRestoredKeyboardAfterPick = useCallback(() => {
    if (!viewportEnv.isIOS) return;
    const input = inputRef.current;
    if (input && document.activeElement === input) {
      input.blur();
    }
  }, [viewportEnv.isIOS]);
  const handleImagePickChange = useCallback(() => {
    dispatchComposer({ type: 'IMAGE_PICK_CHANGE' });
    dismissRestoredKeyboardAfterPick();
  }, [dismissRestoredKeyboardAfterPick]);
  const handleImagePickCancel = useCallback(() => {
    dispatchComposer({ type: 'IMAGE_PICK_CANCEL' });
    dismissRestoredKeyboardAfterPick();
  }, [dismissRestoredKeyboardAfterPick]);

  const { triggerFilePick, markFileChangeHandled } = useImagePickerGuard({
    fileInputRef,
    onPickStart: handleImagePickStart,
    onPickChange: handleImagePickChange,
    onPickCancel: handleImagePickCancel,
    onViewportResync: triggerViewportSync,
  });

  const clearFooterReleaseTimer = useCallback(() => {
    if (footerReleaseTimerRef.current !== null) {
      window.clearTimeout(footerReleaseTimerRef.current);
      footerReleaseTimerRef.current = null;
    }
  }, []);

  const handleFooterPressStart = useCallback(() => {
    clearFooterReleaseTimer();
    dispatchComposer({ type: 'FOOTER_POINTER_DOWN', draft: draftContextRef.current });
    // Safety auto-release if native OS picker/gesture swallows pointerup/touchend
    footerReleaseTimerRef.current = window.setTimeout(() => {
      footerReleaseTimerRef.current = null;
      dispatchComposer({ type: 'FOOTER_POINTER_RELEASE' });
    }, 600);
  }, [clearFooterReleaseTimer]);

  const handleFooterPressEnd = useCallback(() => {
    clearFooterReleaseTimer();
    // Hold shield briefly across iOS's blur -> click handoff
    footerReleaseTimerRef.current = window.setTimeout(() => {
      footerReleaseTimerRef.current = null;
      dispatchComposer({ type: 'FOOTER_POINTER_RELEASE' });
    }, 140);
  }, [clearFooterReleaseTimer]);

  useEffect(() => {
    if (!isComposerExpanded) return;
    const handleDocPointerDown = (e: PointerEvent) => {
      const footer = footerRef.current;
      if (footer && footer.contains(e.target as Node)) return;
      dispatchComposer({ type: 'OUTSIDE_POINTER_DOWN', draft: draftContextRef.current });
    };
    document.addEventListener('pointerdown', handleDocPointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handleDocPointerDown, true);
    };
  }, [isComposerExpanded]);

  useEffect(() => {
    return () => {
      clearFooterReleaseTimer();
      if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current);
      if (burstTimerRef.current !== null) window.clearTimeout(burstTimerRef.current);
    };
  }, [clearFooterReleaseTimer]);

  useEffect(() => {
    setReplyTarget(null);
    setComposerText('');
    setComposerImages([]);
    setUploadingImageCount(0);
    dispatchComposer({ type: 'RESET' });
    setExpandedThreads({});
    setDeleteTarget(null);
    setOptimisticMyStars(null);
    setOptimisticLikes({});
    setHighlightedId(null);
    setAiAssistOpen(false);
    setAiAssistLoading(false);
    setAiAssistError(null);
    setAiAssistResult(null);
    setAiAssistKey(null);
    aiAssistReqSeqRef.current += 1;
    lastTapRef.current = null;
    const fresh = sampleHotCommentTags({ count: 6, stars: player.myStars });
    seenTagsRef.current = new Set(fresh);
    setQuickTags(fresh);
  }, [player.id]);

  const composerPlaceholder = replyTarget
    ? `回复 @${replyTarget.replyToNickname}...`
    : getCommentInputPlaceholder(player.id, currentDate);

  useAutoResizeTextarea({
    textareaRef: inputRef,
    value: composerText,
    minHeight: isComposerExpanded ? 44 : 36,
    maxHeight: isComposerExpanded ? (isKeyboardOpen ? 76 : 104) : 36,
  });

  const displayMyStars = optimisticMyStars !== null ? optimisticMyStars : player.myStars;

  const playersById = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players],
  );

  // Deep-link scroll & spotlight highlight when arriving from a notification ("查看详情")
  useEffect(() => {
    if (!focusTarget || focusTarget.seq <= 0) return;
    if (lastHandledFocusSeqRef.current === focusTarget.seq) return;
    lastHandledFocusSeqRef.current = focusTarget.seq;

    const { commentId, replyId } = focusTarget;
    if (!commentId && !replyId) {
      onFocusTargetHandled?.();
      return;
    }

    let resolvedComment = commentId ? comments.find((c) => c.id === commentId) : undefined;
    if (!resolvedComment && replyId) {
      resolvedComment = comments.find((c) => c.replies.some((r) => r.id === replyId));
    }

    if (!resolvedComment) {
      onToast('原评论可能已被删除');
      onFocusTargetHandled?.();
      return;
    }

    const targetReplyExists = replyId
      ? resolvedComment.replies.some((r) => r.id === replyId)
      : false;
    if (targetReplyExists) {
      setExpandedThreads((prev) => ({ ...prev, [resolvedComment.id]: true }));
    }

    const targetNodeId = targetReplyExists && replyId ? replyId : resolvedComment.id;
    const selector =
      targetReplyExists && replyId
        ? `[data-reply-id="${CSS.escape(replyId)}"]`
        : `[data-comment-id="${CSS.escape(resolvedComment.id)}"]`;

    let clearHighlightTimer: number | null = null;
    const scrollTimer = window.setTimeout(() => {
      const container = detailScrollRef.current;
      const targetEl = container?.querySelector<HTMLElement>(selector);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightedId(targetNodeId);
        clearHighlightTimer = window.setTimeout(() => {
          setHighlightedId((curr) => (curr === targetNodeId ? null : curr));
        }, 2350);
      }
      onFocusTargetHandled?.();
    }, 260);

    return () => {
      window.clearTimeout(scrollTimer);
      if (clearHighlightTimer !== null) window.clearTimeout(clearHighlightTimer);
    };
  }, [focusTarget, comments, onFocusTargetHandled, onToast]);

  const applyLikeOverride = (
    likedBy: string[],
    override: boolean | undefined,
    userId: string | undefined,
  ): string[] => {
    if (override === undefined || !userId) return likedBy;
    const has = likedBy.includes(userId);
    if (override && !has) return [...likedBy, userId];
    if (!override && has) return likedBy.filter((id) => id !== userId);
    return likedBy;
  };

  const effectiveComments = useMemo(() => {
    const uid = currentUser?.id;
    return comments.map((c) => {
      const nextLikedBy = applyLikeOverride(c.likedBy, optimisticLikes[c.id], uid);
      let repliesChanged = false;
      const nextReplies = c.replies.map((rep) => {
        const repLikedBy = applyLikeOverride(rep.likedBy, optimisticLikes[rep.id], uid);
        if (repLikedBy !== rep.likedBy) {
          repliesChanged = true;
          return { ...rep, likedBy: repLikedBy };
        }
        return rep;
      });
      if (nextLikedBy === c.likedBy && !repliesChanged) return c;
      return {
        ...c,
        likedBy: nextLikedBy,
        replies: nextReplies,
      };
    });
  }, [comments, optimisticLikes, currentUser?.id]);

  const brightComments = useMemo(
    () => selectBrightComments(effectiveComments, 3, 2),
    [effectiveComments],
  );

  const sortedAllComments = useMemo(
    () => sortPlayerComments(effectiveComments, sortBy),
    [effectiveComments, sortBy],
  );

  const applyServerResult = (next: PlayerPatchResponse | BootstrapResponse) => {
    if ('patch' in next && next.patch && onPlayerPatch) {
      onPlayerPatch(next);
    } else if (!('patch' in next)) {
      onDataUpdate(next);
    }
  };

  const handleUndoInstantRate = async (prevStars: number | null) => {
    setOptimisticMyStars(prevStars);
    setSubmittingRate(true);
    try {
      const nextData =
        prevStars !== null
          ? onPlayerPatch
            ? await api.ratePlayerCompact(player.id, prevStars, undefined, false)
            : await api.ratePlayer(player.id, prevStars, undefined, false)
          : onPlayerPatch
            ? await api.deletePlayerRatingCompact(player.id)
            : await api.deletePlayerRating(player.id);
      applyServerResult(nextData);
      onToast(
        prevStars !== null
          ? `已撤销，恢复对 ${player.nickname} 的 ${starsToHupuScore(prevStars)} 分`
          : `已撤销对 ${player.nickname} 的今日打分`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '撤销失败');
    } finally {
      setOptimisticMyStars(null);
      setSubmittingRate(false);
    }
  };

  const handleInstantRate = async (stars: number) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const prevStars = player.myStars;
    const wasRatedToday = prevStars !== null;
    setOptimisticMyStars(stars);
    setSubmittingRate(true);
    try {
      const nextData = onPlayerPatch
        ? await api.ratePlayerCompact(player.id, stars, undefined, false)
        : await api.ratePlayer(player.id, stars, undefined, false);
      applyServerResult(nextData);
      const score = starsToHupuScore(stars);
      const tier = getStarTierBadge(stars);
      onToast(
        wasRatedToday
          ? `已更新 ${player.nickname} 为 ${score}分 · ${tier.shortTag}`
          : `已给 ${player.nickname} 打 ${score}分 · ${tier.shortTag}`,
        {
          actionLabel: '撤销',
          onAction: () => {
            void handleUndoInstantRate(prevStars);
          },
        },
      );
      if (!composerText.trim()) {
        const fresh = sampleHotCommentTags({ count: 6, stars });
        seenTagsRef.current = new Set(fresh);
        setQuickTags(fresh);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '打分失败');
    } finally {
      setOptimisticMyStars(null);
      setSubmittingRate(false);
    }
  };

  const displayMyStarsRef = useRef(displayMyStars);
  displayMyStarsRef.current = displayMyStars;

  const handleShuffleQuickTags = useCallback(() => {
    const next = sampleHotCommentTags({
      count: 6,
      stars: displayMyStarsRef.current,
      exclude: seenTagsRef.current,
    });
    for (const tag of next) {
      seenTagsRef.current.add(tag);
    }
    if (seenTagsRef.current.size > 260) {
      seenTagsRef.current = new Set(next);
    }
    setQuickTags(next);
    setShuffleSpin(true);
    window.setTimeout(() => setShuffleSpin(false), 320);
  }, []);

  const triggerLikePop = (targetId: string) => {
    setPoppingLikeId(null);
    window.requestAnimationFrame(() => {
      setPoppingLikeId(targetId);
      if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current);
      popTimerRef.current = window.setTimeout(() => {
        setPoppingLikeId((curr) => (curr === targetId ? null : curr));
        popTimerRef.current = null;
      }, 380);
    });
  };

  const triggerDblTapBurst = (commentId: string) => {
    setDblTapBurstId(null);
    window.requestAnimationFrame(() => {
      setDblTapBurstId(commentId);
      if (burstTimerRef.current !== null) window.clearTimeout(burstTimerRef.current);
      burstTimerRef.current = window.setTimeout(() => {
        setDblTapBurstId((curr) => (curr === commentId ? null : curr));
        burstTimerRef.current = null;
      }, 700);
    });
  };

  const handleLikeComment = async (
    commentId: string,
    surface: 'detail' | 'detail_dbltap' = 'detail',
  ) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (inFlightLikesRef.current.has(commentId)) {
      return;
    }
    const currentItem = effectiveComments.find((c) => c.id === commentId);
    const currentlyLiked = Boolean(currentItem && currentItem.likedBy.includes(currentUser.id));
    if (surface === 'detail_dbltap' && currentlyLiked) {
      triggerLikePop(commentId);
      return;
    }
    if (!currentlyLiked) {
      triggerLikePop(commentId);
      if (surface === 'detail_dbltap') {
        triggerDblTapBurst(commentId);
      }
    }
    inFlightLikesRef.current.add(commentId);
    setOptimisticLikes((prev) => ({ ...prev, [commentId]: !currentlyLiked }));
    try {
      const next = onPlayerPatch
        ? await api.toggleCommentLikeCompact(commentId, { surface })
        : await api.toggleCommentLike(commentId, { surface });
      applyServerResult(next);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    } finally {
      inFlightLikesRef.current.delete(commentId);
      setOptimisticLikes((prev) => {
        if (!(commentId in prev)) return prev;
        const next = { ...prev };
        delete next[commentId];
        return next;
      });
    }
  };

  const handleCommentBodyTap = (
    e: React.MouseEvent<HTMLParagraphElement>,
    comment: CommentRecord,
    isLiked: boolean,
  ) => {
    const now = Date.now();
    const prev = lastTapRef.current;
    if (
      prev &&
      prev.commentId === comment.id &&
      now - prev.at <= 300 &&
      Math.hypot(e.clientX - prev.x, e.clientY - prev.y) <= 36
    ) {
      lastTapRef.current = null;
      window.getSelection?.()?.removeAllRanges();
      if (!isLiked) {
        void handleLikeComment(comment.id, 'detail_dbltap');
      } else {
        triggerLikePop(comment.id);
      }
      return;
    }
    lastTapRef.current = { commentId: comment.id, at: now, x: e.clientX, y: e.clientY };
  };

  const currentAssistCacheKey = `${player.id}:${displayMyStars ?? 'none'}`;

  const fetchAiCommentAssist = async (refresh: boolean) => {
    const reqSeq = aiAssistReqSeqRef.current + 1;
    aiAssistReqSeqRef.current = reqSeq;
    setAiAssistLoading(true);
    setAiAssistError(null);
    try {
      const res = await api.getAiCommentAssist(player.id, {
        stars: displayMyStars,
        refresh,
      });
      if (aiAssistReqSeqRef.current !== reqSeq) return;
      if (!Array.isArray(res.options) || res.options.length === 0) {
        setAiAssistError('暂未生成合适短评，可点击重试');
        return;
      }
      setAiAssistResult(res);
      setAiAssistKey(currentAssistCacheKey);
    } catch (err) {
      if (aiAssistReqSeqRef.current !== reqSeq) return;
      setAiAssistError(err instanceof Error ? err.message : 'AI 帮写开小差了，请稍后重试');
    } finally {
      if (aiAssistReqSeqRef.current === reqSeq) {
        setAiAssistLoading(false);
      }
    }
  };

  const aiAssistContextRef = useRef({
    effectiveShowAiCommentAssist,
    currentUser,
    aiAssistOpen,
    playerId: player.id,
    displayMyStars,
    aiAssistResult,
    aiAssistKey,
    currentAssistCacheKey,
    fetchAiCommentAssist,
    onRequireAuth,
  });
  aiAssistContextRef.current = {
    effectiveShowAiCommentAssist,
    currentUser,
    aiAssistOpen,
    playerId: player.id,
    displayMyStars,
    aiAssistResult,
    aiAssistKey,
    currentAssistCacheKey,
    fetchAiCommentAssist,
    onRequireAuth,
  };

  const handleToggleAiAssist = useCallback(() => {
    const ctx = aiAssistContextRef.current;
    if (!ctx.effectiveShowAiCommentAssist) return;
    if (!ctx.currentUser) {
      ctx.onRequireAuth();
      return;
    }
    if (ctx.aiAssistOpen) {
      setAiAssistOpen(false);
      return;
    }
    setAiAssistOpen(true);
    track('ai_comment_assist_open', {
      player_id: ctx.playerId,
      stars: ctx.displayMyStars !== null ? starsToHupuScore(ctx.displayMyStars) : -1,
      source_page: 'player_detail_assist',
    });
    if (
      ctx.aiAssistResult &&
      ctx.aiAssistKey === ctx.currentAssistCacheKey &&
      ctx.aiAssistResult.options.length > 0
    ) {
      return;
    }
    void ctx.fetchAiCommentAssist(false);
  }, []);

  const quickTagsAiAssist = useMemo(
    () =>
      effectiveShowAiCommentAssist
        ? {
            label: 'AI帮写',
            active: aiAssistOpen,
            loading: aiAssistLoading,
            onClick: handleToggleAiAssist,
          }
        : null,
    [effectiveShowAiCommentAssist, aiAssistOpen, aiAssistLoading, handleToggleAiAssist],
  );

  const handlePickQuickTag = useCallback((tag: string) => {
    const ctx = aiAssistContextRef.current;
    if (!ctx.currentUser) {
      ctx.onRequireAuth();
      return;
    }
    track('rating_quicktag_use', { surface: 'detail', tag });
    setComposerText((prev) => appendShortTagToComposer(prev, tag, 240));
    setAiAssistOpen(false);
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, []);

  const handlePickAiAssistOption = (option: AiCommentAssistOption) => {
    track('ai_comment_assist_pick', {
      player_id: player.id,
      style: option.style,
      source: aiAssistResult?.source ?? 'fallback',
      source_page: 'player_detail_assist',
    });
    setComposerText((prev) => appendShortTagToComposer(prev, option.text, 240));
    setAiAssistOpen(false);
    window.requestAnimationFrame(() => {
      const input = inputRef.current;
      if (input) {
        input.focus();
        const end = input.value.length;
        try {
          input.setSelectionRange(end, end);
        } catch {
          // Ignore non-selectable input edge cases
        }
      }
    });
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deletingComment) return;
    setDeletingComment(true);
    try {
      const next =
        deleteTarget.kind === 'comment'
          ? onPlayerPatch
            ? await api.deleteCommentCompact(deleteTarget.id)
            : await api.deleteComment(deleteTarget.id)
          : onPlayerPatch
            ? await api.deleteReplyCompact(deleteTarget.id)
            : await api.deleteReply(deleteTarget.id);
      applyServerResult(next);
      if (deleteTarget.kind === 'comment' && replyTarget?.commentId === deleteTarget.id) {
        setReplyTarget(null);
      }
      onToast(deleteTarget.kind === 'comment' ? '已删除该评论' : '已删除该回复');
      setDeleteTarget(null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeletingComment(false);
    }
  };

  const handleLikeReply = async (replyId: string) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (inFlightLikesRef.current.has(replyId)) {
      return;
    }
    let currentlyLiked = false;
    for (const c of effectiveComments) {
      const found = c.replies.find((r) => r.id === replyId);
      if (found) {
        currentlyLiked = found.likedBy.includes(currentUser.id);
        break;
      }
    }
    inFlightLikesRef.current.add(replyId);
    setOptimisticLikes((prev) => ({ ...prev, [replyId]: !currentlyLiked }));
    try {
      const next = onPlayerPatch
        ? await api.toggleReplyLikeCompact(replyId)
        : await api.toggleReplyLike(replyId);
      applyServerResult(next);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    } finally {
      inFlightLikesRef.current.delete(replyId);
      setOptimisticLikes((prev) => {
        if (!(replyId in prev)) return prev;
        const next = { ...prev };
        delete next[replyId];
        return next;
      });
    }
  };

  const startReply = (commentId: string, toUserId: string | undefined, toNickname: string) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setAiAssistOpen(false);
    setReplyTarget({
      commentId,
      replyToUserId: toUserId,
      replyToNickname: toNickname,
    });
    const input = inputRef.current;
    if (input) {
      input.focus();
      const end = input.value.length;
      try {
        input.setSelectionRange(end, end);
      } catch {
        // Ignore non-selectable input edge cases
      }
    }
  };

  const toggleThreadExpanded = (commentId: string) => {
    setExpandedThreads((prev) => ({ ...prev, [commentId]: !prev[commentId] }));
  };

  const handleTriggerImagePick = () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (composerImages.length + uploadingImageCount >= COMMENT_IMAGE_MAX_COUNT) {
      onToast(`每条最多上传 ${COMMENT_IMAGE_MAX_COUNT} 张配图`);
      return;
    }
    // Never call inputRef.current?.blur() before opening the OS photo picker:
    // invoke fileInput.click() directly inside the native user click gesture.
    triggerFilePick();
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    const hasFiles = Boolean(files && files.length > 0);
    markFileChangeHandled(hasFiles);
    if (!files || files.length === 0) {
      triggerViewportSync();
      return;
    }
    const remaining = Math.max(
      0,
      COMMENT_IMAGE_MAX_COUNT - composerImages.length - uploadingImageCount,
    );
    const batchCount = Math.min(files.length, remaining);
    if (batchCount <= 0) {
      e.target.value = '';
      triggerViewportSync();
      return;
    }
    setUploadingImageCount((c) => c + batchCount);
    try {
      const { uploaded, errors } = await uploadCommentImageFiles(files, composerImages.length);
      if (uploaded.length > 0) {
        setComposerImages((prev) => [...prev, ...uploaded].slice(0, COMMENT_IMAGE_MAX_COUNT));
      }
      if (errors.length > 0) {
        onToast(errors[0]);
      }
    } finally {
      setUploadingImageCount((c) => Math.max(0, c - batchCount));
      e.target.value = '';
      triggerViewportSync();
    }
  };

  const handleSubmitComposer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const clean = composerText.trim();
    const imagesPayload = composerImages.length > 0 ? composerImages : undefined;
    if (!clean && !imagesPayload) {
      onToast(replyTarget ? '请输入回复内容或上传配图' : '请输入评论内容或上传配图');
      return;
    }
    if (submittingComment || uploadingImageCount > 0) return;

    const targetReply = replyTarget;
    const isAnon = commentAnonymous;

    setSubmittingComment(true);
    try {
      if (targetReply) {
        const next = onPlayerPatch
          ? await api.addReplyCompact(
              targetReply.commentId,
              clean,
              targetReply.replyToUserId,
              targetReply.replyToNickname,
              isAnon,
              undefined,
              imagesPayload,
            )
          : await api.addReply(
              targetReply.commentId,
              clean,
              targetReply.replyToUserId,
              targetReply.replyToNickname,
              isAnon,
              imagesPayload,
            );
        applyServerResult(next);
        setExpandedThreads((prev) => ({ ...prev, [targetReply.commentId]: true }));
        setReplyTarget(null);
        setComposerText('');
        setComposerImages([]);
        dispatchComposer({ type: 'SUBMIT_SUCCESS' });
        inputRef.current?.blur();
        onToast(
          isAnon
            ? `已匿名回复 ${targetReply.replyToNickname}`
            : `已回复 ${targetReply.replyToNickname}`,
        );
      } else {
        const next = onPlayerPatch
          ? await api.addCommentCompact(player.id, clean, isAnon, imagesPayload)
          : await api.addComment(player.id, clean, isAnon, imagesPayload);
        applyServerResult(next);
        setComposerText('');
        setComposerImages([]);
        setAiAssistOpen(false);
        dispatchComposer({ type: 'SUBMIT_SUCCESS' });
        inputRef.current?.blur();
        onToast(isAnon ? '匿名评论已发布' : '评论已发布');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '发布失败');
    } finally {
      setSubmittingComment(false);
    }
  };

  const renderCommentAvatar = (
    item: Pick<
      CommentRecord,
      | 'authorId'
      | 'authorNickname'
      | 'authorJerseyNumber'
      | 'authorAvatarBg'
      | 'authorAvatarPreset'
      | 'authorRole'
      | 'authorHiddenFromRoster'
      | 'anonymous'
    >,
    size: 'xs' | 'sm',
  ) => {
    if (item.anonymous) {
      const boxClass = size === 'xs' ? 'w-6 h-6' : 'w-9 h-9';
      const iconClass = size === 'xs' ? 'w-3 h-3' : 'w-4 h-4';
      return (
        <div
          aria-hidden="true"
          className={`${boxClass} rounded-full bg-[#332E2B] text-white/90 flex items-center justify-center shrink-0`}
        >
          <EyeOff className={iconClass} />
        </div>
      );
    }
    const authorPlayer = playersById.get(item.authorId);
    const resolvedRole = authorPlayer?.role ?? item.authorRole;
    const isSystemAdmin = Boolean(item.authorHiddenFromRoster && resolvedRole === 'super_admin');
    const resolvedNickname = authorPlayer?.nickname ?? item.authorNickname;
    const resolvedJersey =
      authorPlayer?.jerseyNumber ??
      item.authorJerseyNumber ??
      (resolvedRole === 'spectator' ? '--' : '00');
    const avatarNode = (
      <PlayerAvatar
        nickname={resolvedNickname}
        jerseyNumber={resolvedJersey}
        avatarBg={authorPlayer?.avatarBg ?? item.authorAvatarBg}
        avatarPreset={authorPlayer?.avatarPreset ?? item.authorAvatarPreset}
        role={resolvedRole}
        isSystemAdmin={isSystemAdmin}
        size={size}
        shape="circle"
      />
    );
    const canOpenActivity = Boolean(
      !isSystemAdmin &&
        item.authorId &&
        item.authorId !== 'anonymous' &&
        item.authorId !== 'deleted' &&
        (authorPlayer ||
          resolvedRole === 'spectator' ||
          resolvedRole === 'player' ||
          resolvedRole === 'admin'),
    );
    if (!canOpenActivity) {
      return avatarNode;
    }
    return (
      <button
        type="button"
        onClick={() => onViewActivity(item.authorId)}
        aria-label={`查看 ${resolvedNickname} 的个人活动记录`}
        className="shrink-0 rounded-full hover:ring-2 hover:ring-[#C60100]/35 active:scale-95 transition-all"
      >
        {avatarNode}
      </button>
    );
  };

  const sortOptions: { key: CommentSortMode; label: string }[] = [
    { key: 'latest', label: '最新' },
    { key: 'bright', label: '最亮' },
    { key: 'earliest', label: '最早' },
  ];

  const handleSortChange = (nextSort: CommentSortMode) => {
    if (nextSort === sortBy) return;
    const container = detailScrollRef.current;
    const section = allCommentsSectionRef.current;
    const isStickyActive = Boolean(
      container &&
        section &&
        container.getBoundingClientRect().top - section.getBoundingClientRect().top > 1,
    );

    setSortBy(nextSort);

    if (isStickyActive && container && section) {
      window.requestAnimationFrame(() => {
        const targetTop =
          container.scrollTop +
          (section.getBoundingClientRect().top - container.getBoundingClientRect().top);
        const prefersReducedMotion =
          typeof window !== 'undefined' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        container.scrollTo({
          top: Math.max(0, targetTop),
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
        });
      });
    }
  };

  const renderSectionCountHeading = (title: string, count: number) => (
    <h2 className="inline-flex items-center gap-1 text-[15px] font-bold text-[#141518] tabular-nums leading-none">
      <span>{title}</span>
      <span className="text-[12.5px] font-semibold text-[#6B7280] leading-none">
        /{count}
      </span>
    </h2>
  );

  const renderCommentCard = (c: CommentRecord, section: 'bright' | 'all') => {
    const isLiked = Boolean(currentUser && c.likedBy.includes(currentUser.id));
    const isExpanded = Boolean(expandedThreads[c.id]);
    const visibleReplies = isExpanded ? c.replies : c.replies.slice(0, 1);
    const remainingReplyCount = getRemainingReplyCount(c.replies.length, 1);
    const isCommentHighlighted = section === 'all' && highlightedId === c.id;

    return (
      <article
        key={`${section}-${c.id}`}
        data-comment-id={section === 'all' ? c.id : undefined}
        className={`py-2.5 first:pt-1.5 -mx-1.5 px-1.5 rounded-lg transition-colors ${
          isCommentHighlighted ? 'comment-focus-highlight' : ''
        }`}
      >
        <div className="flex items-start gap-2">
          {renderCommentAvatar(c, 'sm')}

          <div className="flex-1 min-w-0">
            {/* Author Nickname */}
            <div className="flex items-center gap-1.5 min-w-0 leading-none">
              <span className="text-[12.5px] font-normal text-[#8E95A2] truncate leading-tight">
                {c.authorNickname}
              </span>
            </div>

            {/* Author Star Rating Row (Compact Hupu style, hidden for anonymous) */}
            {!c.anonymous && c.authorStars !== null && (
              <div className="mt-[2px] flex items-center">
                <StarDisplay
                  score={starsToHupuScore(c.authorStars)}
                  size="xs"
                  tone="red"
                  blurUnlit
                />
              </div>
            )}

            {/* Comment Content (double-tap to like on touch & desktop) */}
            <div className="relative">
              {c.content.trim().length > 0 && (
                <p
                  data-testid={section === 'all' ? `comment-body-${c.id}` : undefined}
                  onClick={(e) => handleCommentBodyTap(e, c, isLiked)}
                  className="mt-1 text-[14.5px] leading-[1.45] text-[#141518] break-words touch-manipulation select-none cursor-pointer"
                >
                  {c.content}
                </p>
              )}
              {c.images && c.images.length > 0 && <CommentImageGrid images={c.images} />}
              {dblTapBurstId === c.id && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none select-none absolute left-1/2 top-1/2 z-10 inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[#C60100] text-white text-[11px] font-bold shadow-md hupu-dbltap-burst"
                >
                  <Lightbulb className="w-3 h-3 fill-white/30" />
                  <span>亮了 +1</span>
                </span>
              )}
            </div>

            {/* Compact Hupu Meta & Action Row */}
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[11.5px]">
                <span className="text-[#9CA3AF] tabular-nums">
                  {formatHupuTime(c.createdAt)}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    startReply(
                      c.id,
                      c.anonymous ? undefined : c.authorId,
                      c.authorNickname,
                    )
                  }
                  aria-label={`回复 ${c.authorNickname}`}
                  className="py-0.5 px-1 -mx-0.5 text-[11.5px] font-medium text-[#5B6270] hover:text-[#141518] active:opacity-70"
                >
                  回复
                </button>
                {(c.canDelete || canModerateComments) && (
                  <button
                    type="button"
                    data-testid={`delete-comment-btn-${c.id}`}
                    onClick={() =>
                      setDeleteTarget({
                        kind: 'comment',
                        id: c.id,
                        authorNickname: c.authorNickname,
                        content: c.content,
                        imageCount: c.images?.length ?? 0,
                        replyCount: c.replies.length,
                      })
                    }
                    aria-label={`删除 ${c.authorNickname} 的评论`}
                    className="py-0.5 px-1 inline-flex items-center gap-0.5 text-[11.5px] font-medium text-[#9CA3AF] hover:text-[#C60100] transition-colors"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                    <span>删除</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-testid={section === 'all' ? `comment-like-btn-${c.id}` : undefined}
                  onClick={() => void handleLikeComment(c.id, 'detail')}
                  aria-label={`点亮 ${c.authorNickname} 的评论`}
                  aria-pressed={isLiked}
                  className={`min-h-[26px] px-2.5 rounded-full inline-flex items-center gap-1 text-[11.5px] leading-none tabular-nums whitespace-nowrap active:scale-95 transition-all ${
                    isLiked
                      ? 'bg-[#FEF0F0] text-[#C60100] ring-1 ring-inset ring-[#C60100]/22 font-semibold'
                      : 'bg-[#F5F6F8] text-[#6B7280] hover:bg-[#ECEEF2] hover:text-[#141518] font-medium'
                  }`}
                >
                  <Lightbulb
                    className={`w-[13.5px] h-[13.5px] shrink-0 ${
                      isLiked ? 'fill-[#C60100]/18 text-[#C60100]' : ''
                    } ${poppingLikeId === c.id ? 'hupu-like-pop' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{c.likedBy.length > 0 ? `亮了 ${c.likedBy.length}` : '亮了'}</span>
                </button>

                {onShareComment && (
                  <button
                    type="button"
                    data-track="click_comment_poster_open"
                    onClick={() => onShareComment(player, c)}
                    aria-label={`分享 ${c.authorNickname} 的亮回复海报`}
                    className="h-[26px] w-[26px] rounded-full inline-flex items-center justify-center text-[#8E95A2] hover:text-[#141518] hover:bg-[#F5F6F8] active:scale-95 transition-all"
                  >
                    <ExternalLink className="w-[13.5px] h-[13.5px]" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {/* Compact Indented Nested Replies */}
            {c.replies.length > 0 && (
              <div className="mt-1.5 space-y-1">
                {visibleReplies.map((rep) => {
                  const repLiked = Boolean(
                    currentUser && rep.likedBy.includes(currentUser.id),
                  );
                  const isReplyHighlighted = section === 'all' && highlightedId === rep.id;
                  return (
                    <div
                      key={`${section}-${rep.id}`}
                      data-reply-id={section === 'all' ? rep.id : undefined}
                      className={`flex items-start gap-2 rounded-lg px-1 py-0.5 -mx-1 transition-colors ${
                        isReplyHighlighted ? 'comment-focus-highlight' : ''
                      }`}
                    >
                      {renderCommentAvatar(rep, 'xs')}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1 text-[12px] leading-tight min-w-0">
                          <span className="font-normal text-[#8E95A2] truncate">
                            {rep.authorNickname}
                          </span>
                          {rep.replyToNickname && (
                            <span className="text-[#A0A6B1] truncate">
                              回复 {rep.replyToNickname}
                            </span>
                          )}
                        </div>

                        {rep.content.trim().length > 0 && (
                          <p className="mt-0.5 text-[14px] leading-[1.42] text-[#181A1F] break-words">
                            {rep.content}
                          </p>
                        )}
                        {rep.images && rep.images.length > 0 && (
                          <CommentImageGrid images={rep.images} compact />
                        )}

                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-[11px]">
                            <span className="text-[#9CA3AF] tabular-nums">
                              {formatHupuTime(rep.createdAt)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                startReply(
                                  c.id,
                                  rep.anonymous ? undefined : rep.authorId,
                                  rep.authorNickname,
                                )
                              }
                              aria-label={`回复 ${rep.authorNickname}`}
                              className="py-0.5 px-1 -mx-0.5 text-[11px] font-medium text-[#5B6270] hover:text-[#141518]"
                            >
                              回复
                            </button>
                            {(rep.canDelete || canModerateComments) && (
                              <button
                                type="button"
                                data-testid={`delete-reply-btn-${rep.id}`}
                                onClick={() =>
                                  setDeleteTarget({
                                    kind: 'reply',
                                    id: rep.id,
                                    authorNickname: rep.authorNickname,
                                    content: rep.content,
                                    imageCount: rep.images?.length ?? 0,
                                  })
                                }
                                aria-label={`删除 ${rep.authorNickname} 的回复`}
                                className="py-0.5 px-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-[#9CA3AF] hover:text-[#C60100] transition-colors"
                              >
                                <Trash2 className="w-3 h-3" aria-hidden="true" />
                                <span>删除</span>
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => handleLikeReply(rep.id)}
                            aria-label={`点亮 ${rep.authorNickname} 的回复`}
                            aria-pressed={repLiked}
                            className={`h-5 px-1 inline-flex items-center gap-1 text-[11px] tabular-nums transition-colors ${
                              repLiked
                                ? 'text-[#C60100] font-semibold'
                                : 'text-[#8E95A2] hover:text-[#141518]'
                            }`}
                          >
                            <Lightbulb
                              className={`w-[13px] h-[13px] ${
                                repLiked ? 'fill-[#C60100]/15 text-[#C60100]' : ''
                              }`}
                            />
                            <span>{rep.likedBy.length}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {remainingReplyCount > 0 && (
                  <button
                    type="button"
                    onClick={() => toggleThreadExpanded(c.id)}
                    className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#5B6270] hover:text-[#141518] leading-none pt-0.5"
                  >
                    <span
                      className="w-4 h-[1px] bg-[#D9DCE3]"
                      aria-hidden="true"
                    />
                    <span>
                      {isExpanded
                        ? '收起回复'
                        : `查看其余 ${remainingReplyCount} 条回复`}
                    </span>
                    <ChevronRight
                      className={`w-3.5 h-3.5 text-[#9CA3AF] transition-transform ${
                        isExpanded ? '-rotate-90' : ''
                      }`}
                    />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </article>
    );
  };

  const sheetNode = (
    <div
      ref={backdropRef}
      className="fixed inset-0 z-[55] flex justify-center bg-black/45 overscroll-none"
      role="dialog"
      aria-modal="true"
      aria-label={`${player.nickname} 虎扑评分详情`}
      style={{
        opacity: isEntered ? 1 : 0,
        transition: 'opacity 180ms ease-out',
        willChange: isEntered ? 'auto' : 'opacity',
      }}
    >
      {isKeyboardOpen && (
        // iOS 26 Safari: the locked backdrop ends at visualViewport bottom, but the floating URL
        // pill + (^ v ✓) bar above the keyboard are translucent, so the page behind would show
        // through between the composer and the keyboard. Extend a solid white panel below.
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-full flex justify-center bg-black/45 pointer-events-none"
          style={{ height: '100vh' }}
        >
          <div className="w-full max-w-[480px] h-full bg-white" />
        </div>
      )}
      <div
        data-overlay-page="true"
        className="w-full max-w-[480px] h-full bg-white flex flex-col overflow-hidden relative sheet-panel-gpu"
        style={{
          transform: isEntered ? 'none' : 'translate3d(0, 20px, 0)',
          transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          willChange: isEntered ? 'auto' : 'transform',
        }}
      >
        {/* Fixed Detail Header anchored at top:0 */}
        <header
          className={`absolute top-0 inset-x-0 z-[58] border-b border-[#F0F2F5] pt-safe ${
            isKeyboardOpen ? 'bg-white' : 'bg-white/95 backdrop-blur-md'
          }`}
        >
          <div className="h-12 px-2 flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={onClose}
              aria-label={backLabel}
              className="min-w-[40px] min-h-[44px] flex items-center justify-center text-[#141518] shrink-0"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>

            <button
              type="button"
              onClick={() => onViewActivity(player.id)}
              aria-label={`查看 ${player.nickname} 的个人活动记录`}
              className="flex items-center gap-1.5 min-w-0 flex-1 justify-center px-1.5 py-1 rounded-xl hover:bg-[#F5F5F7] active:scale-95 transition-all"
            >
              <PlayerAvatar
                nickname={player.nickname}
                jerseyNumber={player.jerseyNumber}
                avatarBg={player.avatarBg}
                avatarPreset={player.avatarPreset}
                role={player.role}
                size="xs"
                shape="circle"
              />
              <span className="text-[14.5px] font-bold text-[#141518] truncate">
                {player.nickname}
              </span>
              <span className="text-xs text-[#8E95A2] font-score shrink-0">
                #{player.jerseyNumber}
              </span>
            </button>

            <div className="flex items-center gap-1.5 mr-1 shrink-0">
              {effectiveShowAiScout && onAskAiAboutPlayer && (
                <button
                  type="button"
                  data-testid="detail-ai-scout-btn"
                  onClick={() => {
                    if (!currentUser) {
                      onRequireAuth();
                      return;
                    }
                    track('ai_player_scout_open', {
                      player_id: player.id,
                      source_page: 'player_detail_scout',
                    });
                    onAskAiAboutPlayer(player);
                  }}
                  aria-label={`用 AI 球探点评 ${player.nickname}`}
                  className="h-8 px-2.5 rounded-full bg-[#FEF0F0] hover:bg-[#FDE2E2] active:scale-95 text-[#C60100] ring-1 ring-inset ring-[#C60100]/18 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-all"
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>AI球探</span>
                </button>
              )}

              <button
                type="button"
                data-testid="detail-poster-btn"
                data-track="click_player_poster_open"
                onClick={() => setPosterOpen(true)}
                aria-label={`生成 ${player.nickname} 战报海报`}
                className="h-8 px-2.5 rounded-full bg-[#F5F5F7] hover:bg-[#ECEEF2] active:scale-95 text-[#141518] text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-all"
              >
                <PosterFrameIcon className="w-[14.5px] h-[14.5px] text-[#4B5563]" />
                <span>海报</span>
              </button>
            </div>
          </div>
        </header>

        <div className="header-spacer-detail shrink-0" aria-hidden="true" />

        {/* Scrollable Content */}
        <div
          ref={detailScrollRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain app-scroll bg-white scroll-pt-12 sheet-scroll-layer"
        >
          {/* Ultra-Compact 园区红 Scorecard (maximizes visible comments above the fold) */}
          <section className="px-3 pt-1.5 pb-2 bg-white">
            <div className="rounded-[10px] bg-[#FAF8F8] border border-[#F2ECEC] px-3 py-2">
              {/* Top Band: Left Stacked Brand + Big 园区红 Score + Count | Right 5-Row 园区红 Histogram */}
              <div className="flex items-center gap-2.5">
                <div className="w-[74px] shrink-0 flex flex-col justify-center">
                  <span className="text-[11.5px] font-extrabold tracking-tight text-[#141518] italic leading-none">
                    园区评分
                  </span>
                  <div
                    className={`text-[30px] font-medium leading-[1.08] tracking-[-0.02em] tabular-nums mt-1 ${
                      player.averageScore !== null ? 'text-[#C60100]' : 'text-[#C7C7CC]'
                    }`}
                  >
                    {player.averageScore !== null ? player.averageScore.toFixed(1) : '--'}
                  </div>
                  <p className="text-[10px] text-[#8E95A2] mt-0.5 tabular-nums whitespace-nowrap">
                    {player.ratingCount}人评分
                  </p>
                </div>

                {/* 5-Row Plump Star Distribution (园区红 #C60100 + 1-decimal percentages) */}
                <div className="flex-1 min-w-0 space-y-[2.5px]">
                  {player.starDistribution.map((row) => (
                    <div key={row.stars} className="flex items-center gap-1.5">
                      <div
                        className="w-[44px] flex items-center justify-end gap-[1px] shrink-0"
                        aria-hidden="true"
                      >
                        {Array.from({ length: row.stars }).map((_, idx) => (
                          <PlumpStarSvg
                            key={idx}
                            className="w-[8px] h-[8px] text-[#E68A8A]"
                          />
                        ))}
                      </div>
                      <div className="flex-1 h-[4px] bg-[#FCE8E8] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#C60100] rounded-full transition-all duration-300"
                          style={{
                            width: `${row.percent}%`,
                            minWidth: row.percent > 0 ? '4px' : undefined,
                          }}
                        />
                      </div>
                      <span className="w-[36px] text-right text-[10px] text-[#6B7280] tabular-nums shrink-0">
                        {row.percent.toFixed(1)}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Compact Bottom Instant-Rating Strip (园区红 Stars, no styleTitle on detail page) */}
              {!isSelfCard && (
                <div className="mt-1.5 pt-1.5 border-t border-[#F0E6E6] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {displayMyStars !== null ? (
                      <>
                        <span className="text-[11.5px] font-medium text-[#6B7280] shrink-0">
                          已评分
                        </span>
                        <span className="text-[13.5px] font-medium tracking-[-0.01em] text-[#C60100] tabular-nums shrink-0">
                          {starsToHupuScore(displayMyStars)}分
                        </span>
                        <span
                          data-testid="detail-star-tier-badge"
                          className="px-1.5 py-[2px] rounded-full bg-[#FEF0F0] border border-[#F8D0D0] text-[#C60100] text-[10.5px] font-semibold leading-none whitespace-nowrap truncate"
                        >
                          {getStarTierBadge(displayMyStars).shortTag}
                        </span>
                      </>
                    ) : (
                      <span className="text-[11.5px] font-medium text-[#6B7280]">
                        {currentUser ? '点击星星打分' : '登录后打分'}
                      </span>
                    )}
                  </div>

                  <HupuInlineStarRater
                    value={displayMyStars}
                    onCommit={handleInstantRate}
                    disabled={submittingRate}
                    onRequireAuth={!currentUser ? onRequireAuth : undefined}
                    size="sm"
                    tone="red"
                  />
                </div>
              )}
            </div>
          </section>

          {/* Slim Section Divider */}
          <div className="h-1.5 bg-[#F5F5F7]" aria-hidden="true" />

          {effectiveComments.length === 0 ? (
            <section className="px-3.5 pt-3 pb-10 bg-white">
              <div className="flex items-center justify-between gap-2 mb-2">
                {renderSectionCountHeading('全部回复', 0)}
              </div>
              <div className="py-10 text-center text-[13px] text-[#9CA3AF]">
                今日还没有锐评，快来发出第一条评论吧！
              </div>
            </section>
          ) : (
            <>
              {/* Section 1: 亮回复 (Top liked up to 3, or latest 2 when no comment has likes) */}
              <section
                aria-label="亮回复"
                data-testid="detail-bright-comments"
                className="px-3.5 pt-2.5 pb-1.5 bg-white"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-[3px] h-3.5 rounded-full bg-[#C60100] shrink-0" aria-hidden="true" />
                    {renderSectionCountHeading('亮回复', brightComments.length)}
                  </div>
                </div>

                <div className="divide-y divide-[#F4F5F7]">
                  {brightComments.map((c) => renderCommentCard(c, 'bright'))}
                </div>
              </section>

              {/* Slim Section Divider between 亮回复 and 全部回复 */}
              <div className="h-2 bg-[#F5F5F7]" aria-hidden="true" />

              {/* Section 2: 全部回复 */}
              <section
                ref={allCommentsSectionRef}
                aria-label="全部回复"
                data-testid="detail-all-comments"
                className="pb-4 bg-white [overflow-anchor:none]"
              >
                <div
                  className={`sticky top-0 z-20 px-3.5 pt-2.5 pb-2 border-b border-[#F0F2F5] flex items-center justify-between gap-2 ${
                    isKeyboardOpen ? 'bg-white' : 'bg-white/95 backdrop-blur-md'
                  }`}
                >
                  <div className="flex items-center gap-1 min-w-0">
                    {renderSectionCountHeading('全部回复', effectiveComments.length)}
                  </div>

                  <div
                    role="tablist"
                    aria-label="全部回复排序方式"
                    className="inline-flex items-center bg-[#F5F6F8] p-[2px] rounded-[6px] shrink-0"
                  >
                    {sortOptions.map((opt) => {
                      const active = sortBy === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => handleSortChange(opt.key)}
                          className={`px-2.5 py-[3px] text-[11.5px] rounded-[5px] transition-colors ${
                            active
                              ? 'bg-white text-[#141518] font-semibold shadow-2xs'
                              : 'text-[#6B7280] font-medium hover:text-[#141518]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="px-3.5 divide-y divide-[#F4F5F7]">
                  {sortedAllComments.map((c) => renderCommentCard(c, 'all'))}
                </div>
              </section>
            </>
          )}
        </div>

        {/* Sticky Bottom Comment & Reply Composer Bar (always docked in flex flow with solid bg-white so scrolled content never leaks underneath) */}
        <footer
          ref={footerRef}
          data-composer-floating="false"
          onPointerDownCapture={handleFooterPressStart}
          onTouchStartCapture={handleFooterPressStart}
          onPointerUpCapture={handleFooterPressEnd}
          onPointerCancelCapture={handleFooterPressEnd}
          onTouchEndCapture={handleFooterPressEnd}
          onTouchCancelCapture={handleFooterPressEnd}
          className={`shrink-0 max-h-[calc(100%-52px-env(safe-area-inset-top,0px))] overflow-y-auto no-scrollbar overscroll-y-contain bg-white border-t border-[#ECEEF2] px-3 ${
            isKeyboardOpen ? 'pt-1.5' : 'pt-2'
          }`}
          style={{
            paddingBottom: composerPlacement.paddingBottom,
          }}
        >
          {replyTarget && (
            <div className="mb-1.5 px-2.5 py-1 rounded-lg bg-[#F5F5F7] flex items-center justify-between gap-2 text-xs">
              <span className="text-[#4B5563] truncate">
                正在回复 <strong className="text-[#141518]">@{replyTarget.replyToNickname}</strong>
              </span>
              <button
                type="button"
                onClick={() => setReplyTarget(null)}
                aria-label="取消回复"
                className="p-0.5 text-[#6B7280] hover:text-[#141518] shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Inline 3-Option AI Comment Assist Bar */}
          {effectiveShowAiCommentAssist && aiAssistOpen && !replyTarget && (
            <div
              data-testid="detail-ai-assist-panel"
              className="mb-2 rounded-xl border border-[#F3DADA] bg-[#FFFBFB] px-2.5 py-2 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C60100]">
                  <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>AI 帮写熟人短评</span>
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={aiAssistLoading}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void fetchAiCommentAssist(true)}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium text-[#6B7280] hover:text-[#C60100] hover:bg-[#FEF0F0] transition-colors disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${aiAssistLoading ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>换一批</span>
                  </button>
                  <button
                    type="button"
                    aria-label="收起 AI 帮写"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setAiAssistOpen(false)}
                    className="p-0.5 text-[#9CA3AF] hover:text-[#141518]"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {aiAssistLoading ? (
                <div className="space-y-1.5" aria-busy="true" aria-label="AI 正在生成短评建议">
                  {[0, 1, 2].map((idx) => (
                    <div
                      key={idx}
                      className="h-7 rounded-lg bg-[#F5EAEA]/80 animate-pulse"
                    />
                  ))}
                </div>
              ) : aiAssistError ? (
                <div className="flex items-center justify-between gap-2 py-1 text-[11.5px] text-[#6B7280]">
                  <span className="truncate">{aiAssistError}</span>
                  <button
                    type="button"
                    onClick={() => void fetchAiCommentAssist(true)}
                    className="text-[#C60100] font-semibold shrink-0 hover:underline"
                  >
                    重试
                  </button>
                </div>
              ) : (
                <div className="space-y-1">
                  {(aiAssistResult?.options ?? []).slice(0, 3).map((opt, idx) => (
                    <button
                      key={`${opt.style}-${idx}-${opt.text}`}
                      type="button"
                      data-testid={`ai-assist-option-${idx}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handlePickAiAssistOption(opt)}
                      className="w-full px-2 py-1.5 rounded-lg bg-white hover:bg-[#FEF5F5] border border-[#F2E6E6] flex items-center gap-2 text-left active:scale-[0.99] transition-colors"
                    >
                      <span
                        className={`px-1.5 py-[2px] rounded text-[10px] font-bold leading-none shrink-0 ${
                          ASSIST_STYLE_BADGE_CLASSES[opt.style] ?? 'bg-[#F3F4F6] text-[#4B5563]'
                        }`}
                      >
                        {opt.style}
                      </span>
                      <span className="text-[12.5px] font-medium text-[#1F2937] truncate min-w-0 flex-1">
                        {opt.text}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Persistent Single-Line Short Quick Tags + Fixed AI Assist Chip (stably mounted while typing) */}
          {!replyTarget && (
            <SingleLineQuickTagsBar
              tags={quickTags}
              shuffleSpin={shuffleSpin}
              onShuffle={handleShuffleQuickTags}
              aiAssist={quickTagsAiAssist}
              onPickTag={handlePickQuickTag}
              className="mb-1.5"
              chipRadiusClass="rounded-lg"
              chipBgClass="bg-[#F5F5F7]"
            />
          )}

          {/* Selected Comment/Reply Image Strip */}
          <CommentComposerImageStrip
            images={composerImages}
            uploadingCount={uploadingImageCount}
            disabled={submittingComment}
            compact={isKeyboardOpen}
            onRemove={(filename) =>
              setComposerImages((prev) => prev.filter((img) => img.filename !== filename))
            }
            onTriggerAdd={handleTriggerImagePick}
          />

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={handleImageFileChange}
          />

          <form
            onSubmit={handleSubmitComposer}
            className={isComposerExpanded ? (isKeyboardOpen ? 'space-y-1.5' : 'space-y-2') : 'flex items-center gap-1.5'}
          >
            <label htmlFor="hupu-comment-composer" className="sr-only">
              {replyTarget
                ? `回复 ${replyTarget.replyToNickname}`
                : `评论 ${player.nickname}`}
            </label>
            <div className="relative flex-1 min-w-0 flex items-center">
              <textarea
                ref={inputRef}
                id="hupu-comment-composer"
                rows={1}
                value={composerText}
                aria-placeholder={composerPlaceholder}
                placeholder=""
                onFocus={() => {
                  if (!currentUser) {
                    onRequireAuth();
                    return;
                  }
                  dispatchComposer({ type: 'FOCUS' });
                }}
                onBlur={() => {
                  dispatchComposer({ type: 'BLUR', draft: draftContextRef.current });
                  setIsComposing(false);
                }}
                onCompositionStart={() => setIsComposing(true)}
                onCompositionEnd={() => setIsComposing(false)}
                onChange={(e) => {
                  setComposerText(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleSubmitComposer(e);
                  }
                }}
                maxLength={240}
                className={`w-full min-w-0 pl-3.5 ${
                  composerText.length > 0 ? 'pr-8' : 'pr-3.5'
                } border text-[#141518] resize-none overflow-y-auto focus:outline-none transition-colors ${
                  isComposerExpanded
                    ? `min-h-[44px] ${
                        isKeyboardOpen ? 'max-h-[76px]' : 'max-h-[104px]'
                      } py-2.5 rounded-[14px] bg-white border-[#C60100]/45 text-[14.5px] leading-[1.45]`
                    : 'h-[36px] min-h-[36px] max-h-[36px] py-[8px] rounded-[18px] bg-[#F5F6F8] border-transparent text-[13px] leading-[1.45] overflow-hidden'
                }`}
              />
              {composerText.length === 0 && !isComposing && (
                <span
                  aria-hidden="true"
                  className={`pointer-events-none select-none absolute left-3.5 right-3.5 text-[#9CA3AF] truncate whitespace-nowrap leading-[1.45] ${
                    isComposerExpanded
                      ? 'top-2.5 text-[14.5px]'
                      : 'top-1/2 -translate-y-1/2 text-[13px]'
                  }`}
                >
                  {composerPlaceholder}
                </span>
              )}
              {composerText.length > 0 && (
                <button
                  type="button"
                  data-testid="detail-composer-clear-btn"
                  aria-label="清空输入内容"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setComposerText('');
                    inputRef.current?.focus();
                  }}
                  className={`absolute right-2 w-5 h-5 rounded-full bg-[#D1D5DB]/85 hover:bg-[#9CA3AF] active:scale-90 text-white flex items-center justify-center transition-colors ${
                    isComposerExpanded ? 'top-2.5' : 'top-1/2 -translate-y-1/2'
                  }`}
                >
                  <X className="w-3 h-3 stroke-[2.5]" aria-hidden="true" />
                </button>
              )}
            </div>

            {isComposerExpanded ? (
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleTriggerImagePick}
                    disabled={
                      submittingComment ||
                      composerImages.length + uploadingImageCount >= COMMENT_IMAGE_MAX_COUNT
                    }
                    aria-label={replyTarget ? '添加回复配图' : '添加评论配图'}
                    className={`h-8 px-2.5 rounded-full border text-xs font-medium inline-flex items-center justify-center gap-1 shrink-0 transition-colors disabled:opacity-40 ${
                      composerImages.length > 0
                        ? 'border-[#C60100]/30 bg-[#FEF0F0] text-[#C60100]'
                        : 'border-[#E2E5EB] bg-[#F8F9FB] text-[#6B7280] hover:text-[#141518]'
                    }`}
                  >
                    <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                    <span className="tabular-nums">
                      {composerImages.length > 0
                        ? `配图 ${composerImages.length}/${COMMENT_IMAGE_MAX_COUNT}`
                        : '配图'}
                    </span>
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={commentAnonymous}
                    aria-label={commentAnonymous ? '已开启匿名评论' : '开启匿名评论'}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setCommentAnonymous((v) => !v)}
                    className={`h-8 px-2.5 rounded-full border text-xs font-medium inline-flex items-center gap-1 shrink-0 transition-colors ${
                      commentAnonymous
                        ? 'border-[#141518] bg-[#141518] text-white'
                        : 'border-[#E2E5EB] bg-[#F8F9FB] text-[#6B7280] hover:text-[#141518]'
                    }`}
                  >
                    <EyeOff className="w-3.5 h-3.5 shrink-0" />
                    <span>匿名</span>
                  </button>

                  <span className="text-[11px] text-[#9CA3AF] tabular-nums pl-0.5">
                    {composerText.length}/240
                  </span>
                </div>

                <button
                  type="submit"
                  onMouseDown={(e) => e.preventDefault()}
                  disabled={
                    submittingComment ||
                    uploadingImageCount > 0 ||
                    (!composerText.trim() && composerImages.length === 0)
                  }
                  className="h-8 px-4 rounded-full bg-[#C60100] hover:bg-[#A00100] active:scale-95 text-white text-[13px] font-semibold shrink-0 transition-colors disabled:opacity-45"
                >
                  {submittingComment ? '发送中' : uploadingImageCount > 0 ? '传图' : '发送'}
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleTriggerImagePick}
                  disabled={
                    submittingComment ||
                    composerImages.length + uploadingImageCount >= COMMENT_IMAGE_MAX_COUNT
                  }
                  aria-label={replyTarget ? '添加回复配图' : '添加评论配图'}
                  className={`h-9 px-2 rounded-full border text-xs font-medium inline-flex items-center justify-center gap-0.5 shrink-0 transition-colors disabled:opacity-40 ${
                    composerImages.length > 0
                      ? 'border-[#C60100]/30 bg-[#FEF0F0] text-[#C60100]'
                      : 'border-[#E2E5EB] bg-[#F8F9FB] text-[#6B7280] hover:text-[#141518]'
                  }`}
                >
                  <ImagePlus className="w-4 h-4 shrink-0" />
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={commentAnonymous}
                  aria-label={commentAnonymous ? '已开启匿名评论' : '开启匿名评论'}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setCommentAnonymous((v) => !v)}
                  className={`h-9 px-2.5 rounded-full border text-xs font-medium inline-flex items-center gap-1 shrink-0 transition-colors ${
                    commentAnonymous
                      ? 'border-[#141518] bg-[#141518] text-white'
                      : 'border-[#E2E5EB] bg-[#F8F9FB] text-[#6B7280] hover:text-[#141518]'
                  }`}
                >
                  <EyeOff className="w-3.5 h-3.5 shrink-0" />
                  <span>匿名</span>
                </button>

                <button
                  type="submit"
                  disabled={
                    submittingComment ||
                    uploadingImageCount > 0 ||
                    (!composerText.trim() && composerImages.length === 0)
                  }
                  className="h-9 px-3.5 rounded-full bg-[#C60100] hover:bg-[#A00100] active:scale-95 text-white text-xs font-semibold shrink-0 transition-colors disabled:opacity-45"
                >
                  {submittingComment ? '发送中' : uploadingImageCount > 0 ? '传图' : '发送'}
                </button>
              </>
            )}
          </form>
        </footer>
      </div>

      {/* Player Rating Card Poster Export Modal */}
      <PlayerPosterModal
        open={posterOpen}
        player={player}
        players={players}
        comments={comments}
        styleTitle={styleTitle}
        currentDate={currentDate}
        onClose={() => setPosterOpen(false)}
        onToast={onToast}
      />

      {deleteTarget && (
        <BottomSheetModal
          ariaLabel={deleteTarget.kind === 'comment' ? '确认删除评论' : '确认删除回复'}
          zIndexClass="z-[70]"
          dismissDisabled={deletingComment}
          onClose={() => {
            if (!deletingComment) setDeleteTarget(null);
          }}
        >
          <div className="space-y-4">
            <div>
              <h3 className="text-base font-bold text-[#141518]">
                {deleteTarget.kind === 'comment' ? '删除这条评论？' : '删除这条回复？'}
              </h3>
              <p className="text-xs text-[#6B7280] mt-1">
                {deleteTarget.kind === 'comment' && (deleteTarget.replyCount ?? 0) > 0
                  ? `删除后无法恢复，将同时清除其下的 ${deleteTarget.replyCount} 条回复，不影响球员已有评分。`
                  : '删除后无法恢复，仅移除该条内容，不影响球员已有评分。'}
              </p>
            </div>

            <div className="rounded-xl bg-[#F7F8FA] border border-[#E6E8EC] px-3.5 py-2.5 text-xs text-[#374151] leading-relaxed">
              <p className="font-semibold text-[#141518] mb-1">{deleteTarget.authorNickname}</p>
              <p className="line-clamp-3 break-words">
                {deleteTarget.content.trim() ||
                  (deleteTarget.imageCount && deleteTarget.imageCount > 1
                    ? `[${deleteTarget.imageCount} 张配图]`
                    : '[图片]')}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={deletingComment}
                onClick={() => setDeleteTarget(null)}
                className="min-h-[44px] rounded-xl border border-[#E2E5EB] bg-white hover:bg-[#F8F9FB] text-sm font-semibold text-[#4B5563] transition-colors disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={deletingComment}
                onClick={handleConfirmDelete}
                className="min-h-[44px] rounded-xl bg-[#C60100] hover:bg-[#A00100] active:scale-[0.99] text-sm font-semibold text-white transition-all disabled:opacity-50"
              >
                {deletingComment ? '删除中...' : '确认删除'}
              </button>
            </div>
          </div>
        </BottomSheetModal>
      )}
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(sheetNode, document.body);
  }
  return sheetNode;
};

export const PlayerDetailSheet = React.memo(PlayerDetailSheetInner);
