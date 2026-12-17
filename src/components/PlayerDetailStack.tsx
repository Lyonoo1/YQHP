import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { animate, motion, useMotionValue, useTransform } from 'motion/react';
import type { ShowToastFn } from '../lib/toast';
import {
  getPlayerNavFrameKey,
  resolvePlayerBackLabel,
  type PlayerBackLabelContext,
  type PlayerNavEntry,
} from '../lib/playerNavStack';
import { useOverlayBackGuard } from '../lib/useOverlayBackGuard';
import type { PlayerStyleTitle } from '../shared/hotCommentTags';
import type {
  BootstrapResponse,
  CommentRecord,
  PlayerPatchResponse,
  PlayerSummary,
  PublicPlayer,
} from '../shared/types';
import { PlayerDetailSheet } from './PlayerDetailSheet';

const EASE_IOS = [0.32, 0.72, 0, 1] as const;
const EDGE_SWIPE_ZONE_PX = 32;
const BACK_SWIPE_POP_RATIO = 0.28;
const BACK_SWIPE_POP_VELOCITY = 0.45; // px/ms

interface PlayerDetailStackProps {
  stack: ReadonlyArray<PlayerNavEntry>;
  players: PlayerSummary[];
  commentsByPlayer: Record<string, CommentRecord[]>;
  styleTitleByPlayer: Record<string, PlayerStyleTitle | null>;
  currentUser: PublicPlayer | null;
  currentDate: string;
  zIndexTier: 'default' | 'elevated';
  backLabelContext: PlayerBackLabelContext;
  aiAvailable?: boolean;
  showAiScout?: boolean;
  showAiCommentAssist?: boolean;
  onPop: () => void;
  onClearTopFocusTarget: () => void;
  onShareComment?: (player: PlayerSummary, comment: CommentRecord) => void;
  onRequireAuth: () => void;
  onDataUpdate: (next: BootstrapResponse) => void;
  onPlayerPatch?: (patch: PlayerPatchResponse) => void;
  onToast: ShowToastFn;
  onViewActivity: (playerId: string) => void;
  onAskAiAboutPlayer?: (player: PlayerSummary) => void;
  onSelectMentionedUser?: (userId: string) => void;
}

const StackBackGuardFrame: React.FC<{
  onBack: () => void;
  canClose: () => boolean;
}> = ({ onBack, canClose }) => {
  useOverlayBackGuard(true, onBack, canClose);
  return null;
};

/**
 * iOS UINavigationController 真栈式球友详情页容器：
 * - 为 playerNavStack 中每一帧保持独立挂载（底层页不卸载），100% 保留回复展开态、排序与像素级滚动位置；
 * - 统一使用 Apple 动画曲线 [0.32, 0.72, 0, 1]：push 自右向左滑入 + 底层 -28% 视差暗幕，pop 反向平滑滑出；
 * - 接管左侧边缘右滑跟手返回，采用 MotionValue 直接驱动 GPU transform（全程零 React 重渲染）。
 */
export const PlayerDetailStack: React.FC<PlayerDetailStackProps> = ({
  stack,
  players,
  commentsByPlayer,
  styleTitleByPlayer,
  currentUser,
  currentDate,
  zIndexTier,
  backLabelContext,
  aiAvailable = false,
  showAiScout,
  showAiCommentAssist,
  onPop,
  onClearTopFocusTarget,
  onShareComment,
  onRequireAuth,
  onDataUpdate,
  onPlayerPatch,
  onToast,
  onViewActivity,
  onAskAiAboutPlayer,
  onSelectMentionedUser,
}) => {
  const playersById = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const resolvedFrames = useMemo(
    () =>
      stack
        .map((entry, idx) => {
          const player = playersById.get(entry.playerId) ?? null;
          if (!player) return null;
          return {
            entry,
            player,
            frameKey: getPlayerNavFrameKey(entry, idx),
          };
        })
        .filter((f): f is { entry: PlayerNavEntry; player: PlayerSummary; frameKey: string } =>
          Boolean(f),
        ),
    [stack, playersById],
  );

  const [instantReset, setInstantReset] = useState(false);
  const stackRootRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const dragX = useMotionValue(0);
  const swipeProgress = useMotionValue(0);
  const underParallaxX = useTransform(swipeProgress, (p) => `${28 * p}%`);
  const underScrimOpacity = useTransform(swipeProgress, (p) => Math.max(0, 0.14 * (1 - p)));
  const rootBackdropOpacity = useTransform(swipeProgress, (p) => Math.max(0, 1 - p));

  const onPopRef = useRef(onPop);
  onPopRef.current = onPop;
  const frameCountRef = useRef(resolvedFrames.length);
  frameCountRef.current = resolvedFrames.length;
  const animatingPopRef = useRef(false);
  const edgeDragRef = useRef<{
    active: boolean;
    engaged: boolean;
    touchId: number;
    startX: number;
    startY: number;
    width: number;
    lastDx: number;
    samples: Array<{ x: number; t: number }>;
  } | null>(null);

  const hasHigherDialogAbove = useCallback((): boolean => {
    const selfEl = stackRootRef.current;
    if (!selfEl || typeof document === 'undefined') return false;
    const selfZ = Number.parseInt(window.getComputedStyle(selfEl).zIndex, 10) || 0;
    const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
    const selfIdx = dialogs.indexOf(selfEl);
    return dialogs.some((el, idx) => {
      if (el === selfEl) return false;
      const z = Number.parseInt(window.getComputedStyle(el).zIndex, 10) || 0;
      return z > selfZ || (z === selfZ && idx > selfIdx);
    });
  }, []);

  const commitInstantPop = useCallback(() => {
    setInstantReset(true);
    onPopRef.current();
  }, []);

  useLayoutEffect(() => {
    if (!instantReset) return;
    dragX.set(0);
    swipeProgress.set(0);
    animatingPopRef.current = false;
    const timer = window.setTimeout(() => setInstantReset(false), 32);
    return () => window.clearTimeout(timer);
  }, [instantReset, dragX, swipeProgress]);

  // Reset drag values whenever a new frame is pushed on top
  const topFrameKey = resolvedFrames[resolvedFrames.length - 1]?.frameKey ?? null;
  const prevTopKeyRef = useRef<string | null>(topFrameKey);
  useLayoutEffect(() => {
    if (topFrameKey !== prevTopKeyRef.current) {
      prevTopKeyRef.current = topFrameKey;
      dragX.set(0);
      swipeProgress.set(0);
      animatingPopRef.current = false;
    }
  }, [topFrameKey, dragX, swipeProgress]);

  const triggerAnimatedPop = useCallback(() => {
    if (animatingPopRef.current || frameCountRef.current === 0) return;
    const width = viewportRef.current?.getBoundingClientRect().width || Math.min(window.innerWidth, 480);
    const currentDx = dragX.get();
    const progress = width > 0 ? Math.min(1, Math.max(0, currentDx / width)) : 0;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      commitInstantPop();
      return;
    }

    animatingPopRef.current = true;
    const duration = Math.max(0.12, Math.min(0.26, (1 - progress) * 0.26));
    void Promise.all([
      animate(dragX, width, { duration, ease: EASE_IOS }).finished,
      animate(swipeProgress, 1, { duration, ease: EASE_IOS }).finished,
    ]).then(() => {
      commitInstantPop();
    });
  }, [commitInstantPop, dragX, swipeProgress]);

  const canBackGuardClose = useCallback(
    () => !animatingPopRef.current && !hasHigherDialogAbove(),
    [hasHigherDialogAbove],
  );

  // Left-edge interactive right-swipe back (zero React re-renders during drag)
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || resolvedFrames.length === 0) return;

    const onTouchStart = (e: TouchEvent) => {
      if (animatingPopRef.current || e.touches.length !== 1) return;
      if (hasHigherDialogAbove()) return;

      const t = e.touches[0];
      const rect = viewport.getBoundingClientRect();
      const relX = t.clientX - rect.left;
      if (relX < 0 || relX > EDGE_SWIPE_ZONE_PX) return;

      // 阻止事件冒泡至 window 级 useOverlayBackGuard，避免双套边缘手势冲突
      e.stopPropagation();
      const target = e.target as HTMLElement | null;
      if (
        t.clientX <= 24 &&
        !target?.closest('button, a, input, select, textarea, [role="button"]') &&
        e.cancelable
      ) {
        e.preventDefault();
      }

      edgeDragRef.current = {
        active: true,
        engaged: false,
        touchId: t.identifier,
        startX: t.clientX,
        startY: t.clientY,
        width: rect.width || Math.min(window.innerWidth, 480),
        lastDx: 0,
        samples: [{ x: t.clientX, t: performance.now() }],
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const s = edgeDragRef.current;
      if (!s || !s.active) return;
      const t = Array.from(e.touches).find((item) => item.identifier === s.touchId);
      if (!t) return;

      const dx = t.clientX - s.startX;
      const dy = t.clientY - s.startY;

      if (!s.engaged) {
        if (dx < -4 || (Math.abs(dy) > 12 && Math.abs(dy) > Math.max(0, dx))) {
          edgeDragRef.current = null;
          return;
        }
        if (dx > 7 && dx > Math.abs(dy) * 1.15) {
          s.engaged = true;
        } else {
          return;
        }
      }

      if (e.cancelable) e.preventDefault();
      const clampedDx = Math.max(0, Math.min(dx, s.width));
      s.lastDx = clampedDx;
      dragX.set(clampedDx);
      swipeProgress.set(s.width > 0 ? clampedDx / s.width : 0);

      const now = performance.now();
      s.samples.push({ x: t.clientX, t: now });
      while (s.samples.length > 2 && now - s.samples[0].t > 90) {
        s.samples.shift();
      }
    };

    const finishDrag = (e: TouchEvent) => {
      const s = edgeDragRef.current;
      if (!s) return;
      const ended = Array.from(e.changedTouches).find((item) => item.identifier === s.touchId);
      if (!ended && e.type !== 'touchcancel') return;
      edgeDragRef.current = null;

      if (!s.engaged) return;

      // 防止松手后误点底层元素
      const suppressClick = (ev: MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      window.addEventListener('click', suppressClick, { capture: true, once: true });
      window.setTimeout(() => {
        window.removeEventListener('click', suppressClick, { capture: true });
      }, 60);

      let velocityX = 0;
      if (s.samples.length >= 2) {
        const first = s.samples[0];
        const last = s.samples[s.samples.length - 1];
        const dt = last.t - first.t;
        if (dt > 0) velocityX = (last.x - first.x) / dt;
      }

      const shouldPop =
        e.type !== 'touchcancel' &&
        (s.lastDx >= s.width * BACK_SWIPE_POP_RATIO || velocityX >= BACK_SWIPE_POP_VELOCITY);

      if (shouldPop) {
        triggerAnimatedPop();
      } else {
        animate(dragX, 0, { type: 'spring', stiffness: 460, damping: 38 });
        animate(swipeProgress, 0, { type: 'spring', stiffness: 460, damping: 38 });
      }
    };

    viewport.addEventListener('touchstart', onTouchStart, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', finishDrag);
    window.addEventListener('touchcancel', finishDrag);
    return () => {
      viewport.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', finishDrag);
      window.removeEventListener('touchcancel', finishDrag);
    };
  }, [resolvedFrames.length, dragX, swipeProgress, hasHigherDialogAbove, triggerAnimatedPop]);

  if (resolvedFrames.length === 0) return null;

  const rootZClass = zIndexTier === 'elevated' ? 'z-[85]' : 'z-[55]';
  const isSingleFrame = resolvedFrames.length === 1;

  const node = (
    <div
      ref={stackRootRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${resolvedFrames[resolvedFrames.length - 1].player.nickname} 虎扑评分详情`}
      data-testid="player-detail-stack"
      className={`fixed inset-0 ${rootZClass} flex justify-center overscroll-none`}
    >
      {/* 注册与栈深度匹配的返回守卫，支持安卓硬件返回键与 popstate 逐级退栈 */}
      {resolvedFrames.map((frame) => (
        <StackBackGuardFrame
          key={`guard-${frame.frameKey}`}
          onBack={triggerAnimatedPop}
          canClose={canBackGuardClose}
        />
      ))}

      {/* 外部柔和暗幕：仅单帧右滑时随进度淡出，多帧切换时保持稳定 */}
      <motion.div
        aria-hidden="true"
        style={{ opacity: isSingleFrame ? rootBackdropOpacity : 1 }}
        className="pointer-events-none absolute inset-0 bg-black/38"
      />

      <div
        ref={viewportRef}
        className="relative w-full max-w-[480px] h-full overflow-hidden"
      >
        {resolvedFrames.map((frame, idx) => {
          const isTop = idx === resolvedFrames.length - 1;
          const isCovered = idx < resolvedFrames.length - 1;
          const isUnderTop = idx === resolvedFrames.length - 2;
          const subStack = stack.slice(0, idx + 1);
          const backLabel = resolvePlayerBackLabel(subStack, backLabelContext);

          return (
            <motion.div
              key={frame.frameKey}
              initial={{ x: '100%' }}
              animate={{
                x: isCovered ? '-28%' : '0%',
                transition: instantReset
                  ? { duration: 0 }
                  : { duration: 0.3, ease: EASE_IOS },
              }}
              style={{ zIndex: 10 + idx }}
              aria-hidden={!isTop}
              className={`absolute inset-0 will-change-transform ${
                isTop ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              <motion.div
                style={{
                  x: isTop ? dragX : isUnderTop ? underParallaxX : undefined,
                }}
                className="relative w-full h-full bg-white shadow-[-12px_0_28px_rgba(0,0,0,0.16)]"
              >
                <PlayerDetailSheet
                  player={frame.player}
                  players={players}
                  comments={commentsByPlayer[frame.player.id] ?? []}
                  styleTitle={styleTitleByPlayer[frame.player.id] ?? null}
                  currentUser={currentUser}
                  currentDate={currentDate}
                  focusTarget={isTop ? frame.entry.focusTarget ?? null : null}
                  onFocusTargetHandled={isTop ? onClearTopFocusTarget : undefined}
                  onShareComment={onShareComment}
                  onClose={triggerAnimatedPop}
                  onRequireAuth={onRequireAuth}
                  onDataUpdate={onDataUpdate}
                  onPlayerPatch={onPlayerPatch}
                  onToast={onToast}
                  onViewActivity={onViewActivity}
                  aiAvailable={aiAvailable}
                  showAiScout={showAiScout}
                  showAiCommentAssist={showAiCommentAssist}
                  onAskAiAboutPlayer={onAskAiAboutPlayer}
                  onSelectMentionedUser={onSelectMentionedUser}
                  zIndexTier={zIndexTier}
                  backLabel={backLabel}
                  managedByStack
                  isTopFrame={isTop}
                />

                {isUnderTop && (
                  <motion.div
                    aria-hidden="true"
                    style={{ opacity: underScrimOpacity }}
                    className="pointer-events-none absolute inset-0 z-[99] bg-black"
                  />
                )}
              </motion.div>
            </motion.div>
          );
        })}
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(node, document.body);
  }
  return node;
};
