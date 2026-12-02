import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Brain,
  Check,
  ChevronDown,
  Copy,
  Maximize2,
  Minimize2,
  X,
  RefreshCw,
  Sparkles,
  Square,
  SquarePen,
} from 'lucide-react';
import { api, streamAiChat } from '../lib/api';
import {
  loadAiChatHistory,
  saveAiChatHistory,
  type AiLocalChatMessage,
} from '../lib/aiDock';
import {
  applyChatScrollEvent,
  canProgrammaticFollow,
  createInitialChatScrollState,
  detachAutoFollowOnUserIntent,
  engageAutoFollow,
  markPointerPressEnd,
  markPointerPressStart,
  recordProgrammaticBottomScroll,
  shouldShowJumpToBottom,
  type ChatScrollMetrics,
  type ChatScrollState,
} from '../lib/chatAutoScroll';
import { copyTextToClipboard } from '../lib/clipboard';
import { countCodePoints, sliceByCodePoints, stepSmoothDrain } from '../lib/smoothStream';
import { getShanghaiDateParts } from '../shared/aiAnalytics';
import {
  MAX_AI_SUGGESTIONS,
  buildFollowUpSuggestionPool,
  buildOpeningSuggestionPool,
  mergeSuggestionPools,
  sliceSuggestionPage,
  type AiPromptSuggestion,
} from '../shared/aiPrompts';
import type { AiPublicStatus, MatchRoom, PlayerSummary, PublicPlayer } from '../shared/types';
import { AiMarkdownMessage } from './AiMarkdownMessage';
import { BottomSheetModal } from './BottomSheetModal';

interface AiChatSheetProps {
  open: boolean;
  currentUser: PublicPlayer;
  players: PlayerSummary[];
  rooms: MatchRoom[];
  aiStatus: AiPublicStatus;
  enableThinking: boolean;
  onToggleThinking: (next: boolean) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const AiChatSheet: React.FC<AiChatSheetProps> = ({
  open,
  currentUser,
  players,
  rooms,
  aiStatus,
  enableThinking,
  onToggleThinking,
  onClose,
  onToast,
}) => {
  const [messages, setMessages] = useState<AiLocalChatMessage[]>(() =>
    loadAiChatHistory(currentUser.id),
  );
  const [input, setInput] = useState('');
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [expandedThinkingIds, setExpandedThinkingIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);
  const [openingBatchIndex, setOpeningBatchIndex] = useState(0);
  const [openingLlmItems, setOpeningLlmItems] = useState<AiPromptSuggestion[]>([]);
  const [openingLoading, setOpeningLoading] = useState(false);
  const [followUpBatchIndex, setFollowUpBatchIndex] = useState(0);
  const [followUpLlmByMsgId, setFollowUpLlmByMsgId] = useState<
    Record<string, { items: AiPromptSuggestion[]; sharedItems: AiPromptSuggestion[] }>
  >({});
  const [followUpLoading, setFollowUpLoading] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const openingAbortRef = useRef<AbortController | null>(null);
  const followUpAbortRef = useRef<AbortController | null>(null);
  const openingAttemptedKeyRef = useRef<string | null>(null);
  const attemptedFollowUpIdsRef = useRef<Set<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const jumpButtonRef = useRef<HTMLButtonElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const hasMessagesRef = useRef<boolean>(messages.length > 0);
  hasMessagesRef.current = messages.length > 0;
  const scrollStateRef = useRef<ChatScrollState>(createInitialChatScrollState());
  const scrollRafRef = useRef<number | null>(null);
  const touchGestureRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    lastY: number;
    movedTowardBottom: boolean;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    lastY: 0,
    movedTowardBottom: false,
  });
  const prevUserIdRef = useRef<string>(currentUser.id);
  const thinkingStartRef = useRef<number>(0);

  const smoothStateRef = useRef<{
    assistantId: string | null;
    pendingThinking: string;
    pendingContent: string;
    thinkingCarry: number;
    contentCarry: number;
    lastFrameTime: number;
    networkDone: boolean;
    doneStatus: 'done' | 'aborted';
    thinkingClosed: boolean;
    enableThinking: boolean;
    rafId: number | null;
  }>({
    assistantId: null,
    pendingThinking: '',
    pendingContent: '',
    thinkingCarry: 0,
    contentCarry: 0,
    lastFrameTime: 0,
    networkDone: false,
    doneStatus: 'done',
    thinkingClosed: false,
    enableThinking: false,
    rafId: null,
  });

  const cancelScheduledScroll = useCallback(() => {
    if (scrollRafRef.current !== null) {
      window.cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
  }, []);

  const readScrollMetrics = useCallback((): ChatScrollMetrics | null => {
    const el = scrollRef.current;
    if (!el) return null;
    return {
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    };
  }, []);

  const syncJumpButtonVisibility = useCallback(() => {
    const metrics = readScrollMetrics();
    const shouldShow = metrics ? shouldShowJumpToBottom(scrollStateRef.current, metrics) : false;
    if (!shouldShow && document.activeElement === jumpButtonRef.current) {
      scrollRef.current?.focus({ preventScroll: true });
    }
    setShowJumpToBottom((prev) => (prev === shouldShow ? prev : shouldShow));
  }, [readScrollMetrics]);

  const cancelSmoothDrain = useCallback(() => {
    const s = smoothStateRef.current;
    if (s.rafId !== null) {
      window.cancelAnimationFrame(s.rafId);
      s.rafId = null;
    }
    s.assistantId = null;
    s.pendingThinking = '';
    s.pendingContent = '';
    s.thinkingCarry = 0;
    s.contentCarry = 0;
    s.lastFrameTime = 0;
    s.networkDone = false;
  }, []);

  const scrollToBottom = useCallback(
    (force = false) => {
      if (force) {
        touchGestureRef.current.active = false;
        const metrics = readScrollMetrics();
        scrollStateRef.current = engageAutoFollow(
          scrollStateRef.current,
          metrics ?? undefined,
          performance.now(),
        );
        setShowJumpToBottom(false);
      } else if (!canProgrammaticFollow(scrollStateRef.current)) {
        syncJumpButtonVisibility();
        return;
      }

      cancelScheduledScroll();
      scrollRafRef.current = window.requestAnimationFrame(() => {
        scrollRafRef.current = null;
        const el = scrollRef.current;
        if (!el) return;
        if (!force && !canProgrammaticFollow(scrollStateRef.current)) {
          syncJumpButtonVisibility();
          return;
        }
        const metrics: ChatScrollMetrics = {
          scrollTop: el.scrollTop,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
        };
        const { nextState, targetScrollTop } = recordProgrammaticBottomScroll(
          scrollStateRef.current,
          metrics,
          performance.now(),
        );
        scrollStateRef.current = nextState;
        el.scrollTop = targetScrollTop;
        scrollStateRef.current.lastScrollTop = el.scrollTop;
        setShowJumpToBottom(false);
      });
    },
    [cancelScheduledScroll, readScrollMetrics, syncJumpButtonVisibility],
  );

  // Follow async DOM height changes (e.g. Markdown tables, code blocks, follow-up cards)
  // whenever auto-follow is engaged, without interfering once the user scrolls up.
  useEffect(() => {
    if (!open || typeof ResizeObserver === 'undefined') return;
    const contentEl = contentRef.current;
    if (!contentEl) return;

    const observer = new ResizeObserver(() => {
      if (!hasMessagesRef.current) return;
      if (canProgrammaticFollow(scrollStateRef.current)) {
        scrollToBottom(false);
      } else {
        syncJumpButtonVisibility();
      }
    });
    observer.observe(contentEl);
    return () => observer.disconnect();
  }, [open, scrollToBottom, syncJumpButtonVisibility]);

  const handleUserUpwardIntent = useCallback(() => {
    cancelScheduledScroll();
    scrollStateRef.current = detachAutoFollowOnUserIntent(scrollStateRef.current);
  }, [cancelScheduledScroll]);

  const handleChatScroll = useCallback(() => {
    const metrics = readScrollMetrics();
    if (!metrics) return;
    scrollStateRef.current = applyChatScrollEvent(
      scrollStateRef.current,
      metrics,
      performance.now(),
    );
    if (!scrollStateRef.current.autoFollow) {
      cancelScheduledScroll();
    }
    syncJumpButtonVisibility();
  }, [cancelScheduledScroll, readScrollMetrics, syncJumpButtonVisibility]);

  const handleChatWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      // Ignore horizontal wheel scrolling inside wide Markdown tables/code blocks
      if (e.deltaY < -1 && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
        handleUserUpwardIntent();
      }
    },
    [handleUserUpwardIntent],
  );

  const handleChatTouchStart = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const touch = e.touches[0];
      if (!touch) return;
      cancelScheduledScroll();
      touchGestureRef.current = {
        active: true,
        startX: touch.clientX,
        startY: touch.clientY,
        lastY: touch.clientY,
        movedTowardBottom: false,
      };
      scrollStateRef.current = markPointerPressStart(scrollStateRef.current);
    },
    [cancelScheduledScroll],
  );

  const handleChatTouchMove = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const touch = e.touches[0];
      const gesture = touchGestureRef.current;
      if (!touch || !gesture.active) return;
      const totalDx = touch.clientX - gesture.startX;
      const totalDy = touch.clientY - gesture.startY;
      const stepDy = touch.clientY - gesture.lastY;
      gesture.lastY = touch.clientY;

      // Require clear vertical intent (>8px & steeper than horizontal) so tapping buttons
      // or swiping wide Markdown tables horizontally never falsely detaches auto-follow.
      if (totalDy > 8 && totalDy > Math.abs(totalDx)) {
        gesture.movedTowardBottom = false;
        handleUserUpwardIntent();
      } else if (totalDy < -8 && Math.abs(totalDy) > Math.abs(totalDx) && stepDy < 0) {
        // Swiping finger upward (dy < 0) scrolls DOWN toward latest messages
        gesture.movedTowardBottom = true;
      }
    },
    [handleUserUpwardIntent],
  );

  const handleChatTouchEnd = useCallback(() => {
    const gesture = touchGestureRef.current;
    const movedTowardBottom = gesture.movedTowardBottom;
    gesture.active = false;
    gesture.movedTowardBottom = false;
    const metrics = readScrollMetrics();
    scrollStateRef.current = markPointerPressEnd(
      scrollStateRef.current,
      metrics ?? undefined,
      movedTowardBottom,
    );
    syncJumpButtonVisibility();
  }, [readScrollMetrics, syncJumpButtonVisibility]);

  const handleChatKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home') {
        handleUserUpwardIntent();
      }
    },
    [handleUserUpwardIntent],
  );

  const handleJumpToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    cancelScheduledScroll();
    touchGestureRef.current.active = false;
    touchGestureRef.current.movedTowardBottom = false;

    const metrics: ChatScrollMetrics = {
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    };
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const useSmooth = !streamingId && !prefersReducedMotion;
    const graceMs = useSmooth ? 550 : 240;

    scrollStateRef.current = engageAutoFollow(
      scrollStateRef.current,
      metrics,
      performance.now(),
      graceMs,
    );
    setShowJumpToBottom(false);

    if (useSmooth && typeof el.scrollTo === 'function') {
      const targetTop = Math.max(0, el.scrollHeight - el.clientHeight);
      el.scrollTo({ top: targetTop, behavior: 'smooth' });
    } else {
      const { nextState, targetScrollTop } = recordProgrammaticBottomScroll(
        scrollStateRef.current,
        metrics,
        performance.now(),
        graceMs,
      );
      scrollStateRef.current = nextState;
      el.scrollTop = targetScrollTop;
      scrollStateRef.current.lastScrollTop = el.scrollTop;
      // Schedule one follow-up frame so any in-flight streaming render stays pinned
      scrollToBottom(true);
    }
    // Keep keyboard focus inside the scrollable transcript when the floating control hides
    el.focus({ preventScroll: true });
  }, [cancelScheduledScroll, scrollToBottom, streamingId]);

  // Auto-resize composer textarea cleanly up to 112px
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 112)}px`;
  }, [input]);

  // Reset follow-up shuffle batch when conversation advances
  useEffect(() => {
    followUpAbortRef.current?.abort();
    followUpAbortRef.current = null;
    setFollowUpLoading(false);
    setFollowUpBatchIndex(0);
  }, [messages.length]);

  const scheduleSmoothDrain = useCallback(() => {
    const state = smoothStateRef.current;
    if (state.rafId !== null || !state.assistantId) return;

    const tick = (now: number) => {
      state.rafId = null;
      const activeId = state.assistantId;
      if (!activeId) return;

      const dtMs = state.lastFrameTime > 0 ? now - state.lastFrameTime : 16.67;
      state.lastFrameTime = now;

      let thinkingDelta = '';
      let contentDelta = '';

      if (state.pendingThinking.length > 0) {
        if (state.pendingContent.length > 0) {
          thinkingDelta = state.pendingThinking;
          state.pendingThinking = '';
          state.thinkingCarry = 0;
        } else {
          const pendingCount = countCodePoints(state.pendingThinking);
          const step = stepSmoothDrain({
            pendingCodePoints: pendingCount,
            dtMs,
            carry: state.thinkingCarry,
            streamFinished: state.networkDone,
          });
          state.thinkingCarry = step.nextCarry;
          if (step.take > 0) {
            const { head, rest } = sliceByCodePoints(state.pendingThinking, step.take);
            thinkingDelta = head;
            state.pendingThinking = rest;
          }
        }
      }

      if (state.pendingContent.length > 0) {
        if (!state.thinkingClosed && state.enableThinking) {
          state.thinkingClosed = true;
          setExpandedThinkingIds((prev) => ({ ...prev, [activeId]: false }));
        }
        const pendingCount = countCodePoints(state.pendingContent);
        const step = stepSmoothDrain({
          pendingCodePoints: pendingCount,
          dtMs,
          carry: state.contentCarry,
          streamFinished: state.networkDone,
        });
        state.contentCarry = step.nextCarry;
        if (step.take > 0) {
          const { head, rest } = sliceByCodePoints(state.pendingContent, step.take);
          contentDelta = head;
          state.pendingContent = rest;
        }
      }

      const isFullyDrained =
        state.networkDone &&
        state.pendingThinking.length === 0 &&
        state.pendingContent.length === 0;

      if (thinkingDelta || contentDelta || isFullyDrained) {
        const finalStatus = state.doneStatus;
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== activeId) return m;
            const nextContent = contentDelta ? m.content + contentDelta : m.content;
            const nextThinking = thinkingDelta ? (m.thinking ?? '') + thinkingDelta : m.thinking;
            return {
              ...m,
              thinking: nextThinking,
              thinkingDurationMs: thinkingDelta
                ? Date.now() - thinkingStartRef.current
                : m.thinkingDurationMs,
              content: isFullyDrained
                ? nextContent || (finalStatus === 'aborted' ? '已停止生成' : '暂无回复内容')
                : nextContent,
              status: isFullyDrained ? finalStatus : m.status,
            };
          }),
        );
        scrollToBottom(false);
      }

      if (isFullyDrained) {
        state.assistantId = null;
        state.lastFrameTime = 0;
        setStreamingId(null);
        abortRef.current = null;
        return;
      }

      if (state.pendingThinking.length > 0 || state.pendingContent.length > 0) {
        state.rafId = window.requestAnimationFrame(tick);
      } else {
        state.lastFrameTime = 0;
      }
    };

    state.rafId = window.requestAnimationFrame(tick);
  }, [scrollToBottom]);

  // Isolate conversation history when switching logged-in account
  useEffect(() => {
    if (prevUserIdRef.current !== currentUser.id) {
      abortRef.current?.abort();
      abortRef.current = null;
      openingAbortRef.current?.abort();
      openingAbortRef.current = null;
      followUpAbortRef.current?.abort();
      followUpAbortRef.current = null;
      openingAttemptedKeyRef.current = null;
      attemptedFollowUpIdsRef.current.clear();
      cancelSmoothDrain();
      cancelScheduledScroll();
      touchGestureRef.current.active = false;
      scrollStateRef.current = createInitialChatScrollState();
      setShowJumpToBottom(false);
      setStreamingId(null);
      setOpeningLoading(false);
      setFollowUpLoading(false);
      setOpeningLlmItems([]);
      setFollowUpLlmByMsgId({});
      prevUserIdRef.current = currentUser.id;
      setMessages(loadAiChatHistory(currentUser.id));
      setExpandedThinkingIds({});
      setOpeningBatchIndex(0);
      setFollowUpBatchIndex(0);
    }
  }, [cancelScheduledScroll, cancelSmoothDrain, currentUser.id]);

  // Persist finished messages per user
  useEffect(() => {
    if (!streamingId) {
      saveAiChatHistory(currentUser.id, messages);
    }
  }, [currentUser.id, messages, streamingId]);

  // Cleanup active stream and reset fullscreen on close
  useEffect(() => {
    if (!open) {
      setIsFullscreen(false);
      setIsKeyboardOpen(false);
      cancelSmoothDrain();
      cancelScheduledScroll();
      touchGestureRef.current.active = false;
      scrollStateRef.current = createInitialChatScrollState();
      setShowJumpToBottom(false);
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
        setStreamingId(null);
      }
      if (openingAbortRef.current) {
        openingAbortRef.current.abort();
        openingAbortRef.current = null;
        setOpeningLoading(false);
      }
      if (followUpAbortRef.current) {
        followUpAbortRef.current.abort();
        followUpAbortRef.current = null;
        setFollowUpLoading(false);
      }
    }
  }, [cancelScheduledScroll, cancelSmoothDrain, open]);

  useEffect(() => {
    return () => {
      cancelSmoothDrain();
      cancelScheduledScroll();
      abortRef.current?.abort();
      openingAbortRef.current?.abort();
      followUpAbortRef.current?.abort();
    };
  }, [cancelScheduledScroll, cancelSmoothDrain]);

  useEffect(() => {
    if (open && messages.length > 0) {
      scrollToBottom(true);
    } else if (open && messages.length === 0) {
      cancelScheduledScroll();
      scrollStateRef.current = createInitialChatScrollState();
      setShowJumpToBottom(false);
      if (scrollRef.current) {
        scrollRef.current.scrollTop = 0;
      }
    }
  }, [cancelScheduledScroll, open, messages.length, scrollToBottom]);

  const stopGeneration = useCallback(() => {
    cancelSmoothDrain();
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setStreamingId((activeId) => {
      if (!activeId) return null;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === activeId
            ? {
                ...m,
                status: 'aborted',
                content: m.content || '已停止生成',
              }
            : m,
        ),
      );
      return null;
    });
  }, [cancelSmoothDrain]);

  const sendPrompt = useCallback(
    async (rawText: string, presetTag?: string, overrideHistory?: AiLocalChatMessage[]) => {
      const text = rawText.trim();
      if (!text || streamingId) return;
      if (aiStatus.userDisabled) {
        onToast('您的 AI 球探权限已被超管暂停');
        return;
      }
      if (!aiStatus.configured) {
        onToast('系统超管尚未配置 AI 模型密钥，暂无法发起对话');
        return;
      }

      const baseHistory = overrideHistory ?? messages;

      const userMsg: AiLocalChatMessage = {
        id: `u_${Date.now().toString(36)}`,
        role: 'user',
        content: text,
        status: 'done',
        presetTag,
        createdAt: new Date().toISOString(),
      };

      const assistantId = `a_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const assistantPlaceholder: AiLocalChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        thinking: '',
        status: 'streaming',
        presetTag,
        createdAt: new Date().toISOString(),
      };

      const historyPayload = [
        ...baseHistory
          .filter((m) => m.status !== 'error' && m.content.trim().length > 0)
          .slice(-12)
          .map((m) => ({ role: m.role, content: m.content })),
        { role: 'user' as const, content: text },
      ];

      cancelSmoothDrain();
      smoothStateRef.current = {
        assistantId,
        pendingThinking: '',
        pendingContent: '',
        thinkingCarry: 0,
        contentCarry: 0,
        lastFrameTime: 0,
        networkDone: false,
        doneStatus: 'done',
        thinkingClosed: false,
        enableThinking,
        rafId: null,
      };

      setInput('');
      setMessages([...baseHistory, userMsg, assistantPlaceholder]);
      setStreamingId(assistantId);
      if (enableThinking) {
        setExpandedThinkingIds((prev) => ({ ...prev, [assistantId]: true }));
      }
      thinkingStartRef.current = Date.now();
      scrollToBottom(true);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        await streamAiChat({
          messages: historyPayload,
          enableThinking,
          presetTag,
          signal: controller.signal,
          onThinking: (delta) => {
            if (smoothStateRef.current.assistantId !== assistantId) return;
            smoothStateRef.current.pendingThinking += delta;
            scheduleSmoothDrain();
          },
          onContent: (delta) => {
            if (smoothStateRef.current.assistantId !== assistantId) return;
            smoothStateRef.current.pendingContent += delta;
            scheduleSmoothDrain();
          },
          onDone: (meta) => {
            if (smoothStateRef.current.assistantId !== assistantId) return;
            smoothStateRef.current.networkDone = true;
            smoothStateRef.current.doneStatus = meta.status === 'aborted' ? 'aborted' : 'done';
            scheduleSmoothDrain();
          },
          onError: (errMsg) => {
            cancelSmoothDrain();
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      status: 'error',
                      errorMessage: errMsg,
                    }
                  : m,
              ),
            );
            setStreamingId(null);
            abortRef.current = null;
          },
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        cancelSmoothDrain();
        const msg = err instanceof Error ? err.message : '网络连接中断，请重试';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  status: 'error',
                  errorMessage: msg,
                }
              : m,
          ),
        );
        setStreamingId(null);
        abortRef.current = null;
      }
    },
    [
      aiStatus.configured,
      aiStatus.userDisabled,
      cancelSmoothDrain,
      enableThinking,
      messages,
      onToast,
      scheduleSmoothDrain,
      scrollToBottom,
      streamingId,
    ],
  );

  const handleSelectPrompt = (item: AiPromptSuggestion) => {
    void sendPrompt(item.prompt, item.tag);
  };

  /**
   * Regenerates any completed, aborted, or failed assistant reply cleanly
   * by re-sending its preceding user message with exact prior history.
   */
  const handleRegenerate = useCallback(
    (targetAssistantId: string) => {
      if (streamingId) return;
      const idx = messages.findIndex((m) => m.id === targetAssistantId);
      if (idx <= 0) return;
      let userIdx = idx - 1;
      while (userIdx >= 0 && messages[userIdx]?.role !== 'user') {
        userIdx -= 1;
      }
      const prevUser = userIdx >= 0 ? messages[userIdx] : null;
      if (!prevUser) return;
      const priorHistory = messages.slice(0, userIdx);
      void sendPrompt(prevUser.content, prevUser.presetTag, priorHistory);
    },
    [messages, sendPrompt, streamingId],
  );

  const handleCopy = async (id: string, text: string, toastMessage = '已复制回复内容') => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(id);
      onToast(toastMessage);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
    } else {
      onToast('复制失败，请手动选中复制');
    }
  };

  const handleClear = () => {
    if (streamingId) stopGeneration();
    followUpAbortRef.current?.abort();
    followUpAbortRef.current = null;
    attemptedFollowUpIdsRef.current.clear();
    setFollowUpLoading(false);
    setFollowUpLlmByMsgId({});
    setMessages([]);
    setExpandedThinkingIds({});
    setOpeningBatchIndex(0);
    setFollowUpBatchIndex(0);
    saveAiChatHistory(currentUser.id, []);
    onToast('已开启新对话');
  };

  const handleKeyboardChange = useCallback(
    (kbOpen: boolean) => {
      setIsKeyboardOpen(kbOpen);
      if (kbOpen) {
        scrollToBottom(false);
      }
    },
    [scrollToBottom],
  );

  // Instant data-aware "猜你想问" suggestions (hard-capped at 30 unique items)
  const suggestionCtx = useMemo(
    () => ({ players, rooms, currentUser }),
    [players, rooms, currentUser],
  );

  const localOpeningPool = useMemo(
    () => buildOpeningSuggestionPool(suggestionCtx, MAX_AI_SUGGESTIONS),
    [suggestionCtx],
  );

  const openingPool = useMemo(
    () =>
      openingLlmItems.length > 0
        ? mergeSuggestionPools(
            [localOpeningPool.slice(0, 4), openingLlmItems, localOpeningPool.slice(4)],
            { maxCount: MAX_AI_SUGGESTIONS },
          )
        : localOpeningPool,
    [localOpeningPool, openingLlmItems],
  );

  const openingPage = useMemo(
    () => sliceSuggestionPage(openingPool, openingBatchIndex, 4),
    [openingBatchIndex, openingPool],
  );

  const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null;
  const canShowFollowUps = Boolean(
    !streamingId &&
      !aiStatus.userDisabled &&
      aiStatus.configured &&
      lastMessage &&
      lastMessage.role === 'assistant' &&
      lastMessage.status === 'done' &&
      lastMessage.content.trim().length > 0,
  );

  const followUpContext = useMemo(() => {
    if (!canShowFollowUps || !lastMessage) {
      return { lastUserText: '', askedPrompts: [] as string[] };
    }
    let lastUserText = '';
    for (let i = messages.length - 2; i >= 0; i -= 1) {
      if (messages[i].role === 'user') {
        lastUserText = messages[i].content;
        break;
      }
    }
    const askedPrompts = messages.filter((m) => m.role === 'user').map((m) => m.content);
    return { lastUserText, askedPrompts };
  }, [canShowFollowUps, lastMessage, messages]);

  const followUpPool = useMemo(() => {
    if (!canShowFollowUps || !lastMessage) return [];
    const localFollowUps = buildFollowUpSuggestionPool({
      lastUserText: followUpContext.lastUserText,
      lastAssistantText: lastMessage.content,
      presetTag: lastMessage.presetTag,
      askedPrompts: followUpContext.askedPrompts,
      ctx: suggestionCtx,
      maxCount: MAX_AI_SUGGESTIONS,
    });
    const extras = followUpLlmByMsgId[lastMessage.id];
    if (!extras && openingLlmItems.length === 0) {
      return localFollowUps;
    }
    return mergeSuggestionPools(
      [
        localFollowUps.slice(0, 3),
        extras?.items ?? [],
        localFollowUps.slice(3),
        extras?.sharedItems ?? [],
        openingLlmItems,
      ],
      {
        excludePrompts: followUpContext.askedPrompts,
        maxCount: MAX_AI_SUGGESTIONS,
      },
    );
  }, [
    canShowFollowUps,
    followUpContext.askedPrompts,
    followUpContext.lastUserText,
    followUpLlmByMsgId,
    lastMessage,
    openingLlmItems,
    suggestionCtx,
  ]);

  const followUpPage = useMemo(
    () => sliceSuggestionPage(followUpPool, followUpBatchIndex, 3),
    [followUpBatchIndex, followUpPool],
  );

  const handleShuffleOpening = useCallback(async () => {
    if (openingLoading) return;

    const attemptKey = `${currentUser.id}:${getShanghaiDateParts().dateKey}:${aiStatus.model}`;
    const canFetchLlm =
      aiStatus.configured &&
      !aiStatus.userDisabled &&
      openingAttemptedKeyRef.current !== attemptKey;

    if (!canFetchLlm) {
      setOpeningBatchIndex((prev) => prev + 1);
      return;
    }

    // Latch BEFORE issuing request so a single click cycle can never loop or double-fire
    openingAttemptedKeyRef.current = attemptKey;
    const controller = new AbortController();
    openingAbortRef.current = controller;
    setOpeningLoading(true);

    try {
      const res = await api.fetchAiSuggestions({ mode: 'opening' }, controller.signal);
      if (controller.signal.aborted) return;
      if (Array.isArray(res.items) && res.items.length > 0) {
        setOpeningLlmItems(res.items);
      }
      setOpeningBatchIndex((prev) => prev + 1);
    } catch {
      if (controller.signal.aborted) {
        // Only unlock if caller explicitly closed/aborted mid-flight
        if (openingAttemptedKeyRef.current === attemptKey) {
          openingAttemptedKeyRef.current = null;
        }
        return;
      }
      // Graceful fallback to local 30-item pool; latch stays locked to prevent retry loops
      setOpeningBatchIndex((prev) => prev + 1);
    } finally {
      if (openingAbortRef.current === controller) {
        openingAbortRef.current = null;
        setOpeningLoading(false);
      }
    }
  }, [aiStatus.configured, aiStatus.model, aiStatus.userDisabled, currentUser.id, openingLoading]);

  const handleShuffleFollowUp = useCallback(async () => {
    if (followUpLoading || !canShowFollowUps || !lastMessage) return;

    const msgId = lastMessage.id;
    const canFetchLlm =
      aiStatus.configured &&
      !aiStatus.userDisabled &&
      !attemptedFollowUpIdsRef.current.has(msgId);

    if (!canFetchLlm) {
      setFollowUpBatchIndex((prev) => prev + 1);
      return;
    }

    // Latch BEFORE issuing request so each assistant turn invokes the model at most once
    attemptedFollowUpIdsRef.current.add(msgId);
    const controller = new AbortController();
    followUpAbortRef.current = controller;
    setFollowUpLoading(true);

    try {
      const res = await api.fetchAiSuggestions(
        {
          mode: 'followup',
          lastUserText: followUpContext.lastUserText,
          lastAssistantText: lastMessage.content.slice(0, 800),
          presetTag: lastMessage.presetTag,
          askedPrompts: followUpContext.askedPrompts.slice(-12),
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;

      const llmItems = Array.isArray(res.items) ? res.items : [];
      const sharedItems = Array.isArray(res.sharedOpeningItems) ? res.sharedOpeningItems : [];
      if (llmItems.length > 0 || sharedItems.length > 0) {
        setFollowUpLlmByMsgId((prev) => ({
          ...prev,
          [msgId]: { items: llmItems, sharedItems },
        }));
      }
      if (sharedItems.length > 0 && openingLlmItems.length === 0) {
        setOpeningLlmItems(sharedItems);
        openingAttemptedKeyRef.current = `${currentUser.id}:${getShanghaiDateParts().dateKey}:${aiStatus.model}`;
      }
      setFollowUpBatchIndex((prev) => prev + 1);
    } catch {
      if (controller.signal.aborted) {
        attemptedFollowUpIdsRef.current.delete(msgId);
        return;
      }
      // Graceful fallback to local 30-item pool; latch stays locked to prevent retry loops
      setFollowUpBatchIndex((prev) => prev + 1);
    } finally {
      if (followUpAbortRef.current === controller) {
        followUpAbortRef.current = null;
        setFollowUpLoading(false);
      }
    }
  }, [
    aiStatus.configured,
    aiStatus.model,
    aiStatus.userDisabled,
    canShowFollowUps,
    currentUser.id,
    followUpContext.askedPrompts,
    followUpContext.lastUserText,
    followUpLoading,
    lastMessage,
    openingLlmItems.length,
  ]);

  const promptButtonsDisabled = Boolean(streamingId) || aiStatus.userDisabled || !aiStatus.configured;

  if (!open) return null;

  return (
    <BottomSheetModal
      ariaLabel="园区 AI 球探对话"
      onClose={onClose}
      zIndexClass="z-50"
      showHandle={!isFullscreen && !isKeyboardOpen}
      dragDisabled={isFullscreen || isKeyboardOpen}
      onKeyboardChange={handleKeyboardChange}
      panelClassName={
        isFullscreen
          ? `relative w-screen h-full max-w-none max-h-none bg-white rounded-none ${isKeyboardOpen ? '' : 'pt-safe pb-safe'} shadow-none flex flex-col overflow-hidden`
          : isKeyboardOpen
            ? 'relative w-full max-w-[480px] h-full max-h-full bg-white rounded-t-2xl sm:rounded-2xl pt-2 shadow-2xl flex flex-col overflow-hidden'
            : 'relative w-full max-w-[480px] h-[86%] max-h-[760px] bg-white rounded-t-[28px] sm:rounded-3xl pt-2 pb-safe shadow-2xl flex flex-col overflow-hidden'
      }
    >
      {/* Fixed Opaque Gradient Backdrop Layer (guarantees clean compositing while bubbles scroll) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 ai-sheet-aurora"
      />

      {/* Seamless Transparent Header Flowing Directly on Top Crimson Mist */}
      <div
        data-sheet-drag-zone={isFullscreen || isKeyboardOpen ? undefined : 'true'}
        data-fullscreen={String(isFullscreen)}
        className={`relative z-10 px-4 ${isFullscreen ? 'pt-3' : isKeyboardOpen ? 'pt-1' : 'pt-0.5'} pb-2.5 bg-transparent flex items-center justify-between gap-2 shrink-0`}
      >
        <div className="min-w-0 flex-1 flex items-baseline gap-1.5">
          <h2 className="text-[16px] font-bold tracking-tight text-[#141518] whitespace-nowrap shrink-0">
            园区 AI 球探
          </h2>
          <span className="text-[11px] font-medium text-[#8C939F] tabular-nums truncate min-w-0">
            {aiStatus.model}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onToggleThinking(!enableThinking)}
            aria-pressed={enableThinking}
            aria-label={enableThinking ? '关闭深度思考模式' : '开启深度思考模式'}
            className={`h-8 px-2 rounded-full text-[11px] font-semibold flex items-center gap-1 transition-all whitespace-nowrap active:scale-95 ${
              enableThinking
                ? 'bg-[#C60100]/10 text-[#C60100] ring-1 ring-[#C60100]/20'
                : 'bg-white/80 hover:bg-white text-[#52525B] ring-1 ring-black/[0.06]'
            }`}
          >
            <Brain className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{enableThinking ? '深度思考' : '极速直答'}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsFullscreen((prev) => !prev)}
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? '退出全屏' : '全屏展开对话'}
            title={isFullscreen ? '还原弹窗大小' : '放大全屏'}
            className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-all active:scale-95 ${
              isFullscreen
                ? 'bg-[#C60100]/10 text-[#C60100] ring-1 ring-[#C60100]/20'
                : 'bg-white/80 hover:bg-white text-[#52525B] hover:text-[#141518] ring-1 ring-black/[0.06]'
            }`}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>

          {isFullscreen && (
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭 AI 对话"
              title="关闭"
              className="w-8 h-8 rounded-full bg-white/80 hover:bg-white text-[#52525B] hover:text-[#141518] ring-1 ring-black/[0.06] flex items-center justify-center shrink-0 transition-all active:scale-95"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}

          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="开启新对话"
              title="开启新对话"
              className="w-8 h-8 rounded-full bg-white/80 hover:bg-white text-[#52525B] hover:text-[#141518] ring-1 ring-black/[0.06] flex items-center justify-center shrink-0 transition-all active:scale-95"
            >
              <SquarePen className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}

        </div>
      </div>

      {/* Main Message & Prompt Area */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col">
        <div
          ref={scrollRef}
          tabIndex={-1}
          data-sheet-no-drag="true"
          onScroll={handleChatScroll}
          onWheel={handleChatWheel}
          onTouchStart={handleChatTouchStart}
          onTouchMove={handleChatTouchMove}
          onTouchEnd={handleChatTouchEnd}
          onTouchCancel={handleChatTouchEnd}
          onKeyDown={handleChatKeyDown}
          className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain [overflow-anchor:none] touch-pan-y app-scroll bg-transparent px-4 py-3 focus:outline-none"
        >
        <div ref={contentRef} className={`${isFullscreen ? 'w-full max-w-[780px] mx-auto' : ''}`}>
          {messages.length === 0 ? (
            <div className="pt-4 pb-2 space-y-5">
              {/* Crisp Editorial Greeting */}
              <div className="px-1">
                <p className="text-[22px] font-bold tracking-tight text-[#141518] leading-snug">
                  你好，{currentUser.nickname}
                </p>
                <p className="text-[13.5px] text-[#6B7280] mt-1.5 leading-relaxed">
                  已实时接入园区评分榜、约球房与你的球场战绩。点选下方问题，或直接问我任何篮球话题。
                </p>
              </div>

              {/* Clean Floating "猜你想问" Card */}
              <section
                aria-label="猜你想问"
                className="rounded-2xl bg-white/95 backdrop-blur-md border border-[#E6E9EF] shadow-[0_8px_24px_rgba(15,23,42,0.05)] p-3.5"
              >
                <div className="flex items-center justify-between gap-2 pb-2 px-1">
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#C60100]" aria-hidden="true" />
                    <h3 className="text-[13px] font-bold text-[#141518]">猜你想问</h3>
                    {openingPage.totalPages > 1 && (
                      <span className="text-[11px] font-medium text-[#9CA3AF] tabular-nums">
                        {openingPage.page}/{openingPage.totalPages}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleShuffleOpening()}
                    aria-disabled={openingLoading}
                    aria-busy={openingLoading}
                    aria-label={openingLoading ? '生成中，正在换一换推荐问题' : '换一换推荐问题'}
                    className={`min-h-[34px] px-2.5 rounded-full text-[12px] font-medium inline-flex items-center gap-1 transition-all ${
                      openingLoading
                        ? 'text-[#C60100] bg-[#FEF2F2] cursor-wait opacity-85'
                        : 'text-[#6B7280] hover:text-[#C60100] hover:bg-[#FEF2F2] active:scale-95'
                    }`}
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${openingLoading ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{openingLoading ? '生成中...' : '换一换'}</span>
                  </button>
                </div>

                <div
                  aria-busy={openingLoading}
                  className={`divide-y divide-[#F1F3F6] transition-opacity ${
                    openingLoading ? 'opacity-65' : 'opacity-100'
                  }`}
                >
                  {openingPage.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={promptButtonsDisabled}
                      onClick={() => handleSelectPrompt(item)}
                      className="group w-full min-h-[46px] px-2 py-2.5 flex items-center justify-between gap-2.5 text-left rounded-xl hover:bg-[#F7F8FA] active:scale-[0.995] transition-all disabled:opacity-50"
                    >
                      <span className="text-[13.5px] font-medium text-[#1F2937] group-hover:text-[#141518] leading-snug">
                        {item.label}
                      </span>
                      <ArrowUpRight
                        className="w-4 h-4 text-[#9CA3AF] group-hover:text-[#C60100] shrink-0 transition-colors"
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
              </section>
            </div>
          ) : (
            <div className="space-y-4 pb-3">
              {messages.map((msg) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex flex-col items-end gap-1">
                      <div
                        data-sheet-no-drag="true"
                        className="max-w-[84%] rounded-[20px] rounded-br-[6px] bg-[#C60100] text-white px-4 py-2.5 text-[14.5px] leading-[1.6] tracking-[0.005em] whitespace-pre-wrap break-words select-text cursor-text shadow-[0_6px_18px_rgba(198,1,0,0.18)]"
                      >
                        {msg.content}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.content, '已复制提问内容')}
                        aria-label="复制我的消息"
                        className="inline-flex items-center gap-1 text-[11px] text-[#9CA3AF] hover:text-[#374151] py-0.5 px-1.5 rounded-md hover:bg-[#F3F5F8] active:scale-95 transition-all"
                      >
                        {copiedId === msg.id ? (
                          <Check className="w-3 h-3 text-[#16A34A]" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3 h-3" aria-hidden="true" />
                        )}
                        <span>{copiedId === msg.id ? '已复制' : '复制'}</span>
                      </button>
                    </div>
                  );
                }

                const isThisStreaming = streamingId === msg.id;
                const hasThinking = Boolean(msg.thinking && msg.thinking.trim().length > 0);
                const showThinkingBox =
                  hasThinking || (isThisStreaming && enableThinking && !msg.content);
                const isThinkingOpen = Boolean(expandedThinkingIds[msg.id]);
                const thinkingSec =
                  msg.thinkingDurationMs && msg.thinkingDurationMs > 0
                    ? (msg.thinkingDurationMs / 1000).toFixed(1)
                    : null;

                return (
                  <article key={msg.id} className="w-full flex flex-col items-start gap-1.5">
                    {/* Quiet Unboxed Sender Label */}
                    <span className="text-[11px] font-semibold tracking-wide text-[#8C939F] pl-1">
                      园区 AI 球探
                    </span>

                    {/* Adaptive AI Bubble: pure white in lower half, seamlessly matches top crimson mist as it scrolls up */}
                    <div
                      data-sheet-no-drag="true"
                      className="w-full max-w-[95%] rounded-[20px] rounded-tl-[6px] bg-transparent border border-black/[0.06] shadow-[0_2px_12px_rgba(15,23,42,0.04)] px-4 py-3.5 space-y-2.5"
                    >
                      {/* Collapsible Thinking Process */}
                      {showThinkingBox && (
                        <div className="rounded-xl bg-black/[0.025] border border-black/[0.06] overflow-hidden">
                          <button
                            type="button"
                            aria-expanded={isThinkingOpen}
                            onClick={() =>
                              setExpandedThinkingIds((prev) => ({
                                ...prev,
                                [msg.id]: !prev[msg.id],
                              }))
                            }
                            className="w-full min-h-[38px] px-3.5 py-2 flex items-center justify-between gap-2 text-left text-[12px] text-[#4B5563] hover:text-[#141518] transition-colors"
                          >
                            <span className="flex items-center gap-1.5 font-medium min-w-0 truncate">
                              <Brain className="w-3.5 h-3.5 text-[#C60100] shrink-0" aria-hidden="true" />
                              <span className="truncate">
                                {isThisStreaming && !msg.content
                                  ? '深度思考中...'
                                  : thinkingSec
                                    ? `深度思考过程 · ${thinkingSec}s`
                                    : '深度思考过程'}
                              </span>
                            </span>
                            <ChevronDown
                              className={`w-3.5 h-3.5 text-[#9CA3AF] shrink-0 transition-transform ${
                                isThinkingOpen ? 'rotate-180' : ''
                              }`}
                              aria-hidden="true"
                            />
                          </button>

                          {isThinkingOpen && (
                            <div
                              data-sheet-no-drag="true"
                              className="px-3.5 pb-3 pt-1.5 border-t border-[#EEF0F4] text-[12px] leading-relaxed text-[#6B7280] whitespace-pre-wrap break-words max-h-48 overflow-y-auto select-text cursor-text"
                            >
                              {msg.thinking || '正在整理园区实时榜单、球房和你的战绩数据...'}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Main Assistant Answer */}
                      {msg.status === 'error' ? (
                        <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-3 space-y-2.5">
                          <p className="text-[13px] text-[#B91C1C] font-medium">
                            {msg.errorMessage || '生成失败，请稍后重试'}
                          </p>
                          <button
                            type="button"
                            disabled={Boolean(streamingId)}
                            onClick={() => handleRegenerate(msg.id)}
                            className="min-h-[36px] px-3 rounded-xl bg-white text-[#C60100] border border-[#FECACA] text-xs font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-transform disabled:opacity-50"
                          >
                            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>重新生成</span>
                          </button>
                        </div>
                      ) : msg.content ? (
                        <AiMarkdownMessage
                          content={msg.content}
                          isStreaming={isThisStreaming}
                          onToast={onToast}
                        />
                      ) : isThisStreaming ? (
                        <p className="text-[13.5px] font-medium ai-waiting-shimmer py-0.5">
                          {enableThinking ? '正在结合园区实时数据深度分析...' : '正在组织球探回复...'}
                        </p>
                      ) : null}
                    </div>

                    {/* Quiet Action Row Directly Below AI Bubble: Retry + Copy */}
                    {!isThisStreaming && msg.status !== 'error' && msg.content && (
                      <div className="w-full max-w-[95%] px-1 flex items-center justify-between gap-2 text-[11px] text-[#9CA3AF]">
                        <span>
                          {msg.status === 'aborted' ? '已停止生成' : '基于园区实时数据'}
                        </span>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={Boolean(streamingId)}
                            onClick={() => handleRegenerate(msg.id)}
                            aria-label="重新生成此条回答"
                            className="min-h-[32px] inline-flex items-center gap-1 text-[12px] font-medium text-[#6B7280] hover:text-[#141518] hover:bg-[#F3F5F8] px-2.5 py-1 rounded-lg active:scale-95 transition-all disabled:opacity-45"
                          >
                            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>重试</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopy(msg.id, msg.content)}
                            aria-label="复制回答内容"
                            className="min-h-[32px] inline-flex items-center gap-1 text-[12px] font-medium text-[#6B7280] hover:text-[#141518] hover:bg-[#F3F5F8] px-2.5 py-1 rounded-lg active:scale-95 transition-all"
                          >
                            {copiedId === msg.id ? (
                              <Check className="w-3.5 h-3.5 text-[#16A34A]" aria-hidden="true" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            <span>{copiedId === msg.id ? '已复制' : '复制'}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}

              {/* Contextual Post-Reply "猜你想问" */}
              {canShowFollowUps && followUpPage.items.length > 0 && (
                <section aria-label="猜你想问追问推荐" className="pt-1 ai-block-reveal">
                  <div className="rounded-2xl bg-white border border-[#E6E9EF] shadow-[0_6px_20px_rgba(15,23,42,0.04)] p-3">
                    <div className="flex items-center justify-between gap-2 pb-1.5 px-1">
                      <div className="flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-[#C60100]" aria-hidden="true" />
                        <span className="text-[12px] font-bold text-[#141518]">猜你想问</span>
                        {followUpPage.totalPages > 1 && (
                          <span className="text-[11px] font-medium text-[#9CA3AF] tabular-nums">
                            {followUpPage.page}/{followUpPage.totalPages}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleShuffleFollowUp()}
                        aria-disabled={followUpLoading}
                        aria-busy={followUpLoading}
                        aria-label={followUpLoading ? '生成中，正在换一换追问问题' : '换一换追问问题'}
                        className={`min-h-[32px] px-2 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1 transition-all ${
                          followUpLoading
                            ? 'text-[#C60100] bg-[#FEF2F2] cursor-wait opacity-85'
                            : 'text-[#6B7280] hover:text-[#C60100] hover:bg-[#FEF2F2] active:scale-95'
                        }`}
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${followUpLoading ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>{followUpLoading ? '生成中...' : '换一换'}</span>
                      </button>
                    </div>
                    <div
                      aria-busy={followUpLoading}
                      className={`divide-y divide-[#F1F3F6] transition-opacity ${
                        followUpLoading ? 'opacity-65' : 'opacity-100'
                      }`}
                    >
                      {followUpPage.items.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          disabled={promptButtonsDisabled}
                          onClick={() => handleSelectPrompt(item)}
                          className="group w-full min-h-[44px] px-2 py-2 flex items-center justify-between gap-2 text-left rounded-xl hover:bg-[#F7F8FA] active:scale-[0.995] transition-all disabled:opacity-50"
                        >
                          <span className="text-[13px] font-medium text-[#374151] group-hover:text-[#141518] leading-snug">
                            {item.label}
                          </span>
                          <ArrowUpRight
                            className="w-3.5 h-3.5 text-[#9CA3AF] group-hover:text-[#C60100] shrink-0 transition-colors"
                            aria-hidden="true"
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
        </div>

        {/* Floating Jump-to-Bottom Pill when user scrolls up to browse history */}
        {showJumpToBottom && messages.length > 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-4">
            <button
              ref={jumpButtonRef}
              type="button"
              onClick={handleJumpToBottom}
              aria-label={streamingId ? '回到底部查看最新回答' : '回到底部'}
              className="pointer-events-auto h-9 px-3.5 rounded-full bg-white/95 backdrop-blur-md text-[#141518] border border-black/[0.08] shadow-[0_6px_20px_rgba(15,23,42,0.12)] hover:border-[#C60100]/30 hover:text-[#C60100] inline-flex items-center gap-1.5 text-[12px] font-semibold active:scale-95 transition-all"
            >
              {streamingId && (
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-[#C60100] animate-pulse shrink-0"
                />
              )}
              <ArrowDown className="w-3.5 h-3.5 text-[#C60100] shrink-0" aria-hidden="true" />
              <span>回到底部</span>
            </button>
          </div>
        )}
      </div>

      {/* Pure White Floating Composer Dock */}
      <div className="relative z-10 px-3.5 pt-2 pb-3 bg-white shrink-0">
        <div className={isFullscreen ? 'w-full max-w-[780px] mx-auto' : ''}>
          {aiStatus.userDisabled ? (
            <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-3 text-xs text-[#C60100] font-medium text-center">
              您的 AI 球探使用权限已被系统超管暂停
            </div>
          ) : !aiStatus.configured ? (
            <div className="rounded-2xl bg-[#FFFBEB] border border-[#FDE68A] px-3.5 py-3 text-xs text-[#92400E] font-medium text-center">
              系统超管尚未配置 AI 模型密钥，配置完成后即可开始对话
            </div>
          ) : (
            <div className="rounded-2xl bg-white border border-[#E5E7EB] shadow-[0_6px_22px_rgba(15,23,42,0.06),0_1px_2px_rgba(15,23,42,0.04)] focus-within:border-[#C60100]/45 focus-within:shadow-[0_8px_26px_rgba(198,1,0,0.09)] transition-all p-1.5 pl-3.5 flex items-end gap-2">
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                maxLength={1000}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (!streamingId && input.trim()) {
                      void sendPrompt(input);
                    }
                  }
                }}
                placeholder="问园区榜单、约球推荐或篮球战术..."
                aria-label="输入 AI 提问内容"
                className="flex-1 min-h-[44px] max-h-28 py-2.5 bg-transparent focus:outline-none text-[16px] sm:text-[14.5px] text-[#141518] placeholder:text-[#9CA3AF] resize-none leading-snug"
              />

              {streamingId ? (
                <button
                  type="button"
                  onClick={stopGeneration}
                  aria-label="停止生成"
                  title="停止生成"
                  className="w-11 h-11 rounded-full bg-[#141518] hover:bg-[#27272A] text-white flex items-center justify-center shrink-0 active:scale-95 transition-all shadow-sm"
                >
                  <Square className="w-4 h-4 fill-white" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!input.trim()}
                  onClick={() => void sendPrompt(input)}
                  aria-label="发送消息"
                  title="发送消息"
                  className="w-11 h-11 rounded-full bg-[#C60100] hover:bg-[#A80100] disabled:bg-[#E2E5EA] disabled:text-[#9CA3AF] text-white flex items-center justify-center shrink-0 active:scale-95 transition-all shadow-sm disabled:shadow-none"
                >
                  <ArrowUp className="w-5 h-5 stroke-[2.25]" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </BottomSheetModal>
  );
};
