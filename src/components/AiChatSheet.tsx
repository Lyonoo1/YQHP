import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Maximize2,
  Minimize2,
  RefreshCw,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { streamAiChat } from '../lib/api';
import {
  loadAiChatHistory,
  saveAiChatHistory,
  type AiLocalChatMessage,
} from '../lib/aiDock';
import { copyTextToClipboard } from '../lib/clipboard';
import { countCodePoints, sliceByCodePoints, stepSmoothDrain } from '../lib/smoothStream';
import {
  AI_PROMPT_GROUPS,
  parseStructuredText,
  type AiPromptSuggestion,
  type TextRun,
} from '../shared/aiPrompts';
import type { AiPublicStatus, PublicPlayer } from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';

interface AiChatSheetProps {
  open: boolean;
  currentUser: PublicPlayer;
  aiStatus: AiPublicStatus;
  onlineCount: number;
  activeRoomsCount: number;
  enableThinking: boolean;
  onToggleThinking: (next: boolean) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

const StreamingCaret: React.FC = () => (
  <span
    aria-hidden="true"
    className="inline-block w-[2px] h-[1.05em] bg-[#C60100]/75 align-text-bottom ml-0.5 rounded-full animate-pulse"
  />
);

const StructuredMessageBody: React.FC<{ content: string; isStreaming?: boolean }> = ({
  content,
  isStreaming = false,
}) => {
  const blocks = useMemo(() => parseStructuredText(content), [content]);

  const renderRuns = (runs: TextRun[]) =>
    runs.map((run, idx) => {
      if (run.bold) {
        return (
          <strong key={idx} className="font-semibold text-[#141518]">
            {run.text}
          </strong>
        );
      }
      if (run.code) {
        return (
          <code
            key={idx}
            className="px-1 py-0.5 rounded bg-[#F0F2F5] text-[#141518] font-mono text-[12px]"
          >
            {run.text}
          </code>
        );
      }
      return <React.Fragment key={idx}>{run.text}</React.Fragment>;
    });

  return (
    <div
      data-sheet-no-drag="true"
      className="space-y-1.5 text-[14px] leading-[1.65] text-[#1F2937] break-words select-text cursor-text"
    >
      {blocks.map((block, idx) => {
        const showCaret = isStreaming && idx === blocks.length - 1;
        if (block.type === 'heading') {
          return (
            <p key={idx} className="font-bold text-[#141518] pt-1 text-[14px]">
              {renderRuns(block.runs)}
              {showCaret && <StreamingCaret />}
            </p>
          );
        }
        if (block.type === 'bullet') {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span
                className="text-[#C60100] font-bold leading-[1.65] shrink-0 select-none"
                aria-hidden="true"
              >
                ·
              </span>
              <span className="flex-1 min-w-0">
                {renderRuns(block.runs)}
                {showCaret && <StreamingCaret />}
              </span>
            </div>
          );
        }
        if (block.type === 'ordered') {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span className="text-[#6B7280] font-semibold tabular-nums leading-[1.65] shrink-0">
                {block.index}.
              </span>
              <span className="flex-1 min-w-0">
                {renderRuns(block.runs)}
                {showCaret && <StreamingCaret />}
              </span>
            </div>
          );
        }
        return (
          <p key={idx}>
            {renderRuns(block.runs)}
            {showCaret && <StreamingCaret />}
          </p>
        );
      })}
    </div>
  );
};

export const AiChatSheet: React.FC<AiChatSheetProps> = ({
  open,
  currentUser,
  aiStatus,
  onlineCount,
  activeRoomsCount,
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

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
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

  const scrollToBottom = useCallback((force = false) => {
    window.requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (!el) return;
      if (force || isNearBottomRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    });
  }, []);

  const handleChatScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceToBottom < 84;
  }, []);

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
          // Content has started arriving; flush remaining thinking cleanly so answer flows immediately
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
        // Pause rAF while waiting for next network packet; reset frame clock for next wake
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
      cancelSmoothDrain();
      setStreamingId(null);
      prevUserIdRef.current = currentUser.id;
      setMessages(loadAiChatHistory(currentUser.id));
      setExpandedThinkingIds({});
    }
  }, [cancelSmoothDrain, currentUser.id]);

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
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
        setStreamingId(null);
      }
    }
  }, [cancelSmoothDrain, open]);

  useEffect(() => {
    return () => {
      cancelSmoothDrain();
      abortRef.current?.abort();
    };
  }, [cancelSmoothDrain]);

  useEffect(() => {
    if (open && messages.length > 0) {
      isNearBottomRef.current = true;
      scrollToBottom(true);
    } else if (open && messages.length === 0 && scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [open, messages.length, scrollToBottom]);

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
    async (rawText: string, presetTag?: string) => {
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
        ...messages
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
      setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
      setStreamingId(assistantId);
      if (enableThinking) {
        setExpandedThinkingIds((prev) => ({ ...prev, [assistantId]: true }));
      }
      thinkingStartRef.current = Date.now();
      isNearBottomRef.current = true;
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

  const handleRetry = (failedAssistantId: string) => {
    const idx = messages.findIndex((m) => m.id === failedAssistantId);
    if (idx <= 0) return;
    const prevUser = messages[idx - 1];
    if (!prevUser || prevUser.role !== 'user') return;
    const nextHistory = messages.slice(0, idx - 1);
    setMessages(nextHistory);
    // Defer to allow state update before re-sending
    window.setTimeout(() => {
      void sendPrompt(prevUser.content, prevUser.presetTag);
    }, 0);
  };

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
    setMessages([]);
    setExpandedThinkingIds({});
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
          ? `w-screen h-full max-w-none max-h-none bg-white rounded-none ${isKeyboardOpen ? '' : 'pt-safe pb-safe'} shadow-none flex flex-col overflow-hidden`
          : isKeyboardOpen
            ? 'w-full max-w-[480px] h-full max-h-full bg-white rounded-t-2xl sm:rounded-2xl pt-2 shadow-2xl flex flex-col overflow-hidden'
            : 'w-full max-w-[480px] h-[85%] max-h-[720px] bg-white rounded-t-3xl sm:rounded-2xl pt-2 pb-safe shadow-2xl flex flex-col overflow-hidden'
      }
    >
      {/* Header */}
      <div
        data-sheet-drag-zone={isFullscreen || isKeyboardOpen ? undefined : 'true'}
        data-fullscreen={String(isFullscreen)}
        className={`px-4 ${isFullscreen ? 'pt-3' : isKeyboardOpen ? 'pt-1' : ''} pb-3 border-b border-[#E6E8EC] bg-white flex items-center justify-between gap-2 shrink-0`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h2 className="text-[15px] font-bold text-[#141518] truncate">园区 AI 球探</h2>
            <span className="text-[11px] text-[#6B7280] tabular-nums truncate">
              {aiStatus.model}
            </span>
          </div>
          <p className="text-[11px] text-[#6B7280] mt-0.5 tabular-nums truncate">
            实时同步园区数据 · {onlineCount}人在线 · {activeRoomsCount}个活跃球房
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onToggleThinking(!enableThinking)}
            aria-pressed={enableThinking}
            aria-label={enableThinking ? '关闭深度思考模式' : '开启深度思考模式'}
            className={`h-8 px-2 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap ${
              enableThinking
                ? 'bg-[#FEF2F2] text-[#C60100] border border-[#FECACA]'
                : 'bg-[#F4F5F7] text-[#6B7280] border border-[#E6E8EC]'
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
            className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
              isFullscreen
                ? 'border-[#FECACA] bg-[#FEF2F2] text-[#C60100]'
                : 'border-[#E6E8EC] bg-white text-[#6B7280] hover:text-[#141518]'
            }`}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="清空对话开启新会话"
              title="开启新对话"
              className="w-8 h-8 rounded-lg border border-[#E6E8EC] bg-white text-[#6B7280] hover:text-[#141518] flex items-center justify-center shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭 AI 对话弹窗"
            className="w-8 h-8 rounded-lg border border-[#E6E8EC] bg-white text-[#6B7280] hover:text-[#141518] flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Main Message & Prompt Area */}
      <div
        ref={scrollRef}
        onScroll={handleChatScroll}
        className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain sheet-scroll-layer bg-[#F4F5F7] px-3.5 py-3.5"
      >
        <div className={`space-y-3 ${isFullscreen ? 'w-full max-w-[820px] mx-auto' : ''}`}>
        {messages.length === 0 ? (
          <div className="space-y-3.5">
            <div className="bg-white rounded-2xl border border-[#E6E8EC] p-3.5">
              <p className="text-sm font-bold text-[#141518]">
                你好，{currentUser.nickname}
              </p>
              <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">
                已接入园区实时评分榜、热度榜、约球房与你的个人战绩。直接点选下方常见提示词，或输入任意篮球问题开聊。
              </p>
            </div>

            {AI_PROMPT_GROUPS.map((group) => (
              <section key={group.category} className="space-y-1.5">
                <h3 className="text-[11px] font-semibold text-[#6B7280] px-1">
                  {group.category}
                </h3>
                <div className="space-y-1.5">
                  {group.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={Boolean(streamingId) || aiStatus.userDisabled || !aiStatus.configured}
                      onClick={() => handleSelectPrompt(item)}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white hover:bg-[#FAFAFB] active:scale-[0.99] border border-[#E6E8EC] flex items-center justify-between gap-2 text-left transition-all disabled:opacity-50"
                    >
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-[#141518] truncate">
                          {item.label}
                        </p>
                        <p className="text-[11px] text-[#6B7280] truncate mt-0.5">
                          {item.prompt}
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#9CA3AF] shrink-0" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex flex-col items-end gap-1">
                  <div
                    data-sheet-no-drag="true"
                    className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#141518] text-white px-3.5 py-2.5 text-[14px] leading-relaxed whitespace-pre-wrap break-words select-text cursor-text"
                  >
                    {msg.content}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(msg.id, msg.content, '已复制提问内容')}
                    aria-label="复制我的消息"
                    className="inline-flex items-center gap-1 text-[11px] text-[#6B7280] hover:text-[#141518] py-0.5 px-1.5 rounded-md hover:bg-white/80 active:scale-95 transition-all"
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
              <div key={msg.id} className="flex justify-start">
                <div
                  data-sheet-no-drag="true"
                  className="w-full max-w-[94%] rounded-2xl rounded-tl-sm bg-white border border-[#E6E8EC] px-3.5 py-3 space-y-2.5"
                >
                  {/* Collapsible Thinking Process */}
                  {showThinkingBox && (
                    <div className="rounded-xl bg-[#F8F9FB] border border-[#E6E8EC] overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={isThinkingOpen}
                        onClick={() =>
                          setExpandedThinkingIds((prev) => ({
                            ...prev,
                            [msg.id]: !prev[msg.id],
                          }))
                        }
                        className="w-full min-h-[36px] px-3 py-1.5 flex items-center justify-between gap-2 text-left text-[12px] text-[#4B5563] hover:text-[#141518]"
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
                          className="px-3 pb-2.5 pt-1 border-t border-[#ECEEF2] text-[12px] leading-relaxed text-[#6B7280] whitespace-pre-wrap break-words max-h-48 overflow-y-auto select-text cursor-text"
                        >
                          {msg.thinking || '正在整理园区实时榜单、球房和你的战绩数据...'}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Main Assistant Answer */}
                  {msg.status === 'error' ? (
                    <div className="space-y-2">
                      <p className="text-[13px] text-[#C60100] font-medium">
                        {msg.errorMessage || '生成失败，请稍后重试'}
                      </p>
                      <button
                        type="button"
                        onClick={() => handleRetry(msg.id)}
                        className="h-8 px-3 rounded-lg bg-[#FEF2F2] text-[#C60100] border border-[#FECACA] text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>重试</span>
                      </button>
                    </div>
                  ) : msg.content ? (
                    <StructuredMessageBody content={msg.content} isStreaming={isThisStreaming} />
                  ) : isThisStreaming ? (
                    <p className="text-[13px] text-[#6B7280] flex items-center gap-1.5">
                      <span>{enableThinking ? '正在生成球探分析' : '正在组织回复'}</span>
                      <StreamingCaret />
                    </p>
                  ) : null}

                  {/* Message Actions */}
                  {!isThisStreaming && msg.status !== 'error' && msg.content && (
                    <div className="pt-1 border-t border-[#F3F4F6] flex items-center justify-between text-[11px] text-[#9CA3AF]">
                      <span>
                        {msg.status === 'aborted' ? '已手动停止' : '以上基于园区实时数据生成'}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopy(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 text-[#6B7280] hover:text-[#141518] py-0.5 px-1.5 rounded"
                        >
                          {copiedId === msg.id ? (
                            <Check className="w-3 h-3 text-[#16A34A]" aria-hidden="true" />
                          ) : (
                            <Copy className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>{copiedId === msg.id ? '已复制' : '复制'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
        </div>
      </div>

      {/* Footer Input */}
      <div className="px-3.5 pt-2.5 pb-3 bg-white border-t border-[#E6E8EC] shrink-0">
        <div className={isFullscreen ? 'w-full max-w-[820px] mx-auto' : ''}>
        {aiStatus.userDisabled ? (
          <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2.5 text-xs text-[#C60100] font-medium text-center">
            您的 AI 球探使用权限已被系统超管暂停
          </div>
        ) : !aiStatus.configured ? (
          <div className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2.5 text-xs text-[#92400E] font-medium text-center">
            系统超管尚未配置 AI 模型密钥，配置完成后即可开始对话
          </div>
        ) : (
          <div className="flex items-end gap-2">
              <textarea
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
                className="flex-1 min-h-[44px] max-h-28 px-3.5 py-2.5 rounded-xl bg-[#F4F5F7] border border-[#E6E8EC] focus:border-[#C60100] focus:bg-white focus:outline-none text-[16px] sm:text-sm text-[#141518] placeholder:text-[#9CA3AF] resize-none leading-snug"
              />

              {streamingId ? (
                <button
                  type="button"
                  onClick={stopGeneration}
                  aria-label="停止生成"
                  className="min-h-[44px] px-3.5 rounded-xl bg-[#141518] text-white text-xs font-semibold flex items-center justify-center gap-1 shrink-0 active:scale-95 transition-transform"
                >
                  <Square className="w-3.5 h-3.5 fill-white" aria-hidden="true" />
                  <span>停止</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!input.trim()}
                  onClick={() => void sendPrompt(input)}
                  aria-label="发送消息"
                  className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-[#C60100] disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF] text-white text-xs font-semibold flex items-center justify-center gap-1 shrink-0 active:scale-95 transition-transform"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>发送</span>
                </button>
              )}
            </div>
        )}
        </div>
      </div>
    </BottomSheetModal>
  );
};
