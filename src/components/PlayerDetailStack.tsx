import React, { useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { usePlayerStackTransition } from '../hooks/usePlayerStackTransition';
import {
  getPlayerNavFrameKey,
  resolvePlayerBackLabel,
  type PlayerBackLabelContext,
  type PlayerNavEntry,
} from '../lib/playerNavStack';
import type { ShowToastFn } from '../lib/toast';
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

interface PlayerDetailStackProps {
  stack: ReadonlyArray<PlayerNavEntry>;
  players: PlayerSummary[];
  commentsByPlayer: Record<string, CommentRecord[]>;
  styleTitleByPlayer: Record<string, PlayerStyleTitle | null>;
  currentUser: PublicPlayer | null;
  currentDate: string;
  zIndexTier: 'default' | 'elevated';
  backLabelContext: PlayerBackLabelContext;
  /** 底层主页联动视差元素（仅在移动端且未叠在帖子/通知上时启用） */
  homeParallaxRefs?: ReadonlyArray<React.RefObject<HTMLElement | null>>;
  enableHomeParallax?: boolean;
  /** 栈即将清空（返回起手）回调，用于提前恢复红色状态栏消除白闪 */
  onDismissStart?: () => void;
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
 * 满帧真·iOS UINavigationController 双层 Push 栈容器：
 * - 多帧真栈保活渲染，底层帧不卸载，100% 保留回复展开态、排序与像素级滚动位置；
 * - 物理动画、双帧预合成与边缘右滑由 `usePlayerStackTransition` 纯 GPU 驱动。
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
  homeParallaxRefs,
  enableHomeParallax = false,
  onDismissStart,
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

  const stackRootRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const rootScrimRef = useRef<HTMLDivElement | null>(null);

  const frameKeys = useMemo(() => resolvedFrames.map((f) => f.frameKey), [resolvedFrames]);
  const {
    transitioningKeys,
    triggerAnimatedPop,
    canBackGuardClose,
    registerFrameEl,
    registerFrameScrimEl,
  } = usePlayerStackTransition({
    frameKeys,
    stackRootRef,
    viewportRef,
    rootScrimRef,
    homeParallaxRefs,
    enableHomeParallax,
    onDismissStart,
    onPop,
  });

  if (resolvedFrames.length === 0) return null;

  const rootZClass = zIndexTier === 'elevated' ? 'z-[85]' : 'z-[55]';

  const node = (
    <div
      ref={stackRootRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${resolvedFrames[resolvedFrames.length - 1].player.nickname} 虎扑评分详情`}
      data-testid="player-detail-stack"
      className={`fixed inset-0 ${rootZClass} flex justify-center overscroll-none`}
    >
      {resolvedFrames.map((frame) => (
        <StackBackGuardFrame
          key={`guard-${frame.frameKey}`}
          onBack={() => triggerAnimatedPop(0)}
          canClose={canBackGuardClose}
        />
      ))}

      {/* 柔和暗幕：进场从 0 -> 0.14 同步渐暗，彻底消除首帧黑闪 */}
      <div
        ref={rootScrimRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-black opacity-0"
      />

      <div ref={viewportRef} className="relative w-full max-w-[480px] h-full overflow-hidden">
        {resolvedFrames.map((frame, idx) => {
          const isTop = idx === resolvedFrames.length - 1;
          const isUnderTop = idx === resolvedFrames.length - 2;
          const isBuried = idx < resolvedFrames.length - 2;
          const subStack = stack.slice(0, idx + 1);
          const backLabel = resolvePlayerBackLabel(subStack, backLabelContext);

          return (
            <div
              key={frame.frameKey}
              ref={(el) => registerFrameEl(frame.frameKey, el)}
              style={{
                zIndex: 10 + idx,
                contain: 'layout paint style',
                visibility: isBuried ? 'hidden' : 'visible',
              }}
              aria-hidden={!isTop}
              className={`absolute inset-0 bg-white ${
                isTop ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              {/* iOS 轻量化左侧边缘渐变投影（替代大半径 box-shadow，大幅降低 WebKit 平移开销） */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 -left-5 w-5 bg-gradient-to-l from-black/[0.09] to-transparent"
              />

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
                onClose={() => triggerAnimatedPop(0)}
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
                isTransitioning={transitioningKeys.has(frame.frameKey)}
              />

              {isUnderTop && (
                <div
                  ref={(el) => registerFrameScrimEl(frame.frameKey, el)}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-[99] bg-black opacity-0"
                />
              )}
            </div>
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
