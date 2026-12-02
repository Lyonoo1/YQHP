export const REATTACH_BOTTOM_THRESHOLD_PX = 16;
export const SHOW_JUMP_BUTTON_THRESHOLD_PX = 96;
export const UPWARD_SCROLL_EPSILON_PX = 2;
export const PROGRAMMATIC_SCROLL_GRACE_MS = 180;

export interface ChatScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

export interface ChatScrollState {
  /** Whether streaming updates should keep following the bottom */
  autoFollow: boolean;
  /** True while a touch/pointer gesture is actively pressing on the scroll container */
  isPointerPressing: boolean;
  /** Last observed scrollTop for detecting net upward user movement */
  lastScrollTop: number;
  /** Last observed scrollHeight for distinguishing layout collapse vs user scrolling */
  lastScrollHeight: number;
  /** Last observed clientHeight */
  lastClientHeight: number;
  /** Grace timestamp (ms) during which stale/programmatic scroll events won't falsely detach autoFollow */
  programmaticUntilMs: number;
}

export function createInitialChatScrollState(): ChatScrollState {
  return {
    autoFollow: true,
    isPointerPressing: false,
    lastScrollTop: 0,
    lastScrollHeight: 0,
    lastClientHeight: 0,
    programmaticUntilMs: 0,
  };
}

export function getDistanceToBottom(metrics: ChatScrollMetrics): number {
  const { scrollTop, scrollHeight, clientHeight } = metrics;
  if (
    !Number.isFinite(scrollTop) ||
    !Number.isFinite(scrollHeight) ||
    !Number.isFinite(clientHeight)
  ) {
    return 0;
  }
  return Math.max(0, scrollHeight - scrollTop - clientHeight);
}

/**
 * Returns true if the floating "jump to bottom" button should be displayed.
 */
export function shouldShowJumpToBottom(
  state: Pick<ChatScrollState, 'autoFollow'>,
  metrics: ChatScrollMetrics,
): boolean {
  const scrollable = metrics.scrollHeight - metrics.clientHeight > SHOW_JUMP_BUTTON_THRESHOLD_PX;
  if (!scrollable) return false;
  const dist = getDistanceToBottom(metrics);
  return !state.autoFollow && dist > SHOW_JUMP_BUTTON_THRESHOLD_PX;
}

/**
 * Returns true only when programmatic streaming auto-scroll is allowed.
 * Never fights an active touch hold or a user who has scrolled upward.
 */
export function canProgrammaticFollow(state: ChatScrollState): boolean {
  return state.autoFollow && !state.isPointerPressing;
}

/**
 * Immediately detaches auto-follow upon any explicit upward user intent
 * (wheel deltaY < 0, touch drag downward to view history, PageUp/ArrowUp/Home).
 * Always overrides any active programmatic grace window immediately.
 */
export function detachAutoFollowOnUserIntent(state: ChatScrollState): ChatScrollState {
  return {
    ...state,
    autoFollow: false,
    programmaticUntilMs: 0,
  };
}

/**
 * Marks touch press start so streaming frames never fight the user's finger.
 */
export function markPointerPressStart(state: ChatScrollState): ChatScrollState {
  return {
    ...state,
    isPointerPressing: true,
  };
}

/**
 * Marks touch press end without interrupting upward momentum scrolling.
 * Re-attaches auto-follow on release ONLY if the user explicitly dragged toward the bottom
 * and landed within REATTACH_BOTTOM_THRESHOLD_PX.
 */
export function markPointerPressEnd(
  state: ChatScrollState,
  metrics?: ChatScrollMetrics,
  movedTowardBottom = false,
): ChatScrollState {
  const shouldReattach =
    !state.autoFollow &&
    movedTowardBottom &&
    Boolean(metrics) &&
    getDistanceToBottom(metrics!) <= REATTACH_BOTTOM_THRESHOLD_PX;
  return {
    ...state,
    isPointerPressing: false,
    autoFollow: shouldReattach ? true : state.autoFollow,
  };
}

/**
 * Re-engages auto-follow explicitly (e.g. user sent a message, clicked a suggested prompt,
 * or tapped "jump to bottom"). Keeps observed metrics accurate instead of faking a future scrollTop
 * so stale/clamped scroll events fired before DOM commit can never falsely detach auto-follow.
 */
export function engageAutoFollow(
  state: ChatScrollState,
  metrics?: ChatScrollMetrics,
  nowMs: number = Date.now(),
  graceMs: number = PROGRAMMATIC_SCROLL_GRACE_MS,
): ChatScrollState {
  return {
    ...state,
    autoFollow: true,
    isPointerPressing: false,
    lastScrollTop: metrics ? Math.max(0, metrics.scrollTop) : state.lastScrollTop,
    lastScrollHeight: metrics ? Math.max(0, metrics.scrollHeight) : state.lastScrollHeight,
    lastClientHeight: metrics ? Math.max(0, metrics.clientHeight) : state.lastClientHeight,
    programmaticUntilMs: nowMs + Math.max(0, graceMs),
  };
}

/**
 * Computes the exact bottom targetScrollTop and updates tracked metrics after mutating el.scrollTop.
 */
export function recordProgrammaticBottomScroll(
  state: ChatScrollState,
  metrics: ChatScrollMetrics,
  nowMs: number = Date.now(),
  graceMs: number = PROGRAMMATIC_SCROLL_GRACE_MS,
): { nextState: ChatScrollState; targetScrollTop: number } {
  const targetScrollTop = Math.max(0, metrics.scrollHeight - metrics.clientHeight);
  return {
    targetScrollTop,
    nextState: {
      ...state,
      lastScrollTop: targetScrollTop,
      lastScrollHeight: Math.max(0, metrics.scrollHeight),
      lastClientHeight: Math.max(0, metrics.clientHeight),
      programmaticUntilMs: nowMs + Math.max(0, graceMs),
    },
  };
}

/**
 * Processes a DOM scroll event cleanly:
 * - During an active programmatic scroll grace window, stale async scroll events or layout clamps
 *   do NOT detach auto-follow (explicit user gestures wheel/touchmove/keydown still cancel grace immediately).
 * - Outside the grace window, only a NET upward scroll (exceeding any simultaneous scrollHeight shrinkage
 *   and actually moving away from the bottom) detaches auto-follow. This prevents false detachment when
 *   follow-up cards unmount, thinking boxes collapse, or streaming Markdown tables reflow.
 * - Re-attaches auto-follow when the user actively scrolls downward back within REATTACH_BOTTOM_THRESHOLD_PX.
 */
export function applyChatScrollEvent(
  state: ChatScrollState,
  metrics: ChatScrollMetrics,
  nowMs: number = Date.now(),
): ChatScrollState {
  const scrollTop = Math.max(0, metrics.scrollTop);
  const scrollHeight = Math.max(0, metrics.scrollHeight);
  const clientHeight = Math.max(0, metrics.clientHeight);
  const deltaTop = scrollTop - state.lastScrollTop;
  const deltaHeight = scrollHeight - state.lastScrollHeight;
  const currDist = getDistanceToBottom({ scrollTop, scrollHeight, clientHeight });

  const inProgrammaticGrace = nowMs <= state.programmaticUntilMs;
  let nextAutoFollow = state.autoFollow;

  if (!inProgrammaticGrace) {
    // Only treat as user upward scroll if scrollTop dropped strictly MORE than any simultaneous
    // scrollHeight shrinkage AND we are no longer pinned to the bottom.
    const layoutShrinkComponent = Math.min(0, deltaHeight);
    const isNetUserUpwardScroll =
      currDist > UPWARD_SCROLL_EPSILON_PX &&
      deltaTop < layoutShrinkComponent - UPWARD_SCROLL_EPSILON_PX;

    if (isNetUserUpwardScroll) {
      nextAutoFollow = false;
    } else if (
      !state.autoFollow &&
      !state.isPointerPressing &&
      deltaTop > 0 &&
      currDist <= REATTACH_BOTTOM_THRESHOLD_PX
    ) {
      nextAutoFollow = true;
    }
  }

  return {
    ...state,
    autoFollow: nextAutoFollow,
    lastScrollTop: scrollTop,
    lastScrollHeight: scrollHeight,
    lastClientHeight: clientHeight,
  };
}
