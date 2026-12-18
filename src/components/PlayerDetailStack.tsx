import React, { useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { usePlayerStackScroller } from '../hooks/usePlayerStackScroller';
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
  /** 返回半途回弹取消回调，用于恢复详情页状态栏颜色 */
  onDismissCancel?: () => void;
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

const EMPTY_COMMENTS: CommentRecord[] = [];

const StackBackGuardFrame: React.FC<{
  onBack: () => void;
  canClose: () => boolean;
}> = ({ onBack, canClose }) => {
  useOverlayBackGuard(true, onBack, canClose);
  return null;
};

/**
 * 原生横向 scroll-snap 驱动的多帧真栈容器：
 * - 每帧独立持有原生横向 scroller，DOM 位置固定不 remount，完整保留回复展开态与滚动位置；
 * - 跟手交互完全交由 WebKit 原生滚动与 CSS scroll-timeline（不支持时 rAF 降级）驱动。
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
  onDismissCancel,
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
  const { triggerPop, canBackGuardClose, registerScrollerEl, registerFrameScrimEl } =
    usePlayerStackScroller({
      frameKeys,
      stackRootRef,
      viewportRef,
      rootScrimRef,
      homeParallaxRefs,
      enableHomeParallax,
      onDismissStart,
      onDismissCancel,
      onPop,
    });

  const handleCloseTop = useCallback(() => {
    triggerPop();
  }, [triggerPop]);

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
      data-native-stack-scroll="true"
      className={`fixed inset-0 ${rootZClass} flex justify-center overscroll-none`}
    >
      {resolvedFrames.map((frame) => (
        <StackBackGuardFrame
          key={`guard-${frame.frameKey}`}
          onBack={handleCloseTop}
          canClose={canBackGuardClose}
        />
      ))}

      {/* 栈深 = 1 时由顶层滚动时间线驱动透明度；栈深 >= 2 时保持静态暗幕避免桌面端两侧闪烁 */}
      <div
        ref={rootScrimRef}
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 bg-black ${
          isSingleFrame ? 'opacity-0 stack-under-scrim' : 'opacity-[0.13]'
        }`}
      />

      <div ref={viewportRef} className="relative w-full max-w-[480px] h-full overflow-hidden">
        {resolvedFrames.map((frame, idx) => {
          const isTop = idx === resolvedFrames.length - 1;
          const isUnder = idx === resolvedFrames.length - 2;
          const isBuried = idx < resolvedFrames.length - 2;
          const subStack = stack.slice(0, idx + 1);
          const backLabel = resolvePlayerBackLabel(subStack, backLabelContext);

          return (
            <div
              key={frame.frameKey}
              ref={(el) => registerScrollerEl(frame.frameKey, el)}
              data-top={isTop ? 'true' : undefined}
              style={{
                zIndex: 10 + idx,
                visibility: isBuried ? 'hidden' : 'visible',
              }}
              aria-hidden={!isTop}
              className={`stack-scroller absolute inset-0 ${
                isTop ? 'pointer-events-auto' : 'pointer-events-none'
              } ${isUnder ? 'stack-under-parallax' : ''}`}
            >
              {/* 透明占位：scrollLeft=0 时露出首页或底层帧 */}
              <div aria-hidden="true" className="w-full h-full pointer-events-none" />

              {/* 详情页本体：scrollLeft=W 时完整展示，contain: layout style 保留左侧立体投影 */}
              <div
                style={{ contain: 'layout style' }}
                className="relative w-full h-full bg-white border-l border-black/[0.045]"
              >
                {/* 微信 / iOS 原生左侧边缘立体投影 */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 -left-6 w-6 bg-gradient-to-l from-black/[0.085] via-black/[0.025] to-transparent"
                />

                <PlayerDetailSheet
                  player={frame.player}
                  players={players}
                  comments={commentsByPlayer[frame.player.id] ?? EMPTY_COMMENTS}
                  styleTitle={styleTitleByPlayer[frame.player.id] ?? null}
                  currentUser={currentUser}
                  currentDate={currentDate}
                  focusTarget={isTop ? frame.entry.focusTarget ?? null : null}
                  onFocusTargetHandled={isTop ? onClearTopFocusTarget : undefined}
                  onShareComment={onShareComment}
                  onClose={handleCloseTop}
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

                <div
                  ref={(el) => registerFrameScrimEl(frame.frameKey, el)}
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 z-[99] bg-black opacity-0 ${
                    isUnder ? 'stack-under-scrim' : ''
                  }`}
                />
              </div>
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
