import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PROGRAMMATIC_SCROLL_GRACE_MS,
  REATTACH_BOTTOM_THRESHOLD_PX,
  applyChatScrollEvent,
  canProgrammaticFollow,
  createInitialChatScrollState,
  detachAutoFollowOnUserIntent,
  engageAutoFollow,
  markPointerPressEnd,
  markPointerPressStart,
  recordProgrammaticBottomScroll,
  shouldShowJumpToBottom,
} from './chatAutoScroll';

describe('chatAutoScroll streaming intent state machine', () => {
  it('detaches immediately on tiny upward scroll (even 6px) outside programmatic grace without fighting back', () => {
    let state = createInitialChatScrollState();
    const initial = recordProgrammaticBottomScroll(
      state,
      { scrollTop: 500, scrollHeight: 1000, clientHeight: 500 },
      1000,
    );
    state = initial.nextState;
    assert.equal(initial.targetScrollTop, 500);
    assert.equal(canProgrammaticFollow(state), true);

    // User scrolls up just 6px (after programmatic grace window expires)
    state = applyChatScrollEvent(
      state,
      { scrollTop: 494, scrollHeight: 1000, clientHeight: 500 },
      1000 + PROGRAMMATIC_SCROLL_GRACE_MS + 10,
    );
    assert.equal(state.autoFollow, false, 'tiny 6px upward scroll must detach immediately');
    assert.equal(canProgrammaticFollow(state), false);
  });

  it('detaches at 0ms even inside programmatic grace when explicit user upward intent fires (wheel/touch/key)', () => {
    let state = createInitialChatScrollState();
    state = recordProgrammaticBottomScroll(
      state,
      { scrollTop: 500, scrollHeight: 1000, clientHeight: 500 },
      1000,
    ).nextState;

    // 10ms later (still inside grace window), user wheels up -> explicit intent overrides grace immediately
    state = detachAutoFollowOnUserIntent(state);
    assert.equal(state.autoFollow, false);
    assert.equal(state.programmaticUntilMs, 0);
    assert.equal(canProgrammaticFollow(state), false);
  });

  it('does NOT lose auto-follow when clicking a suggested prompt unmounts follow-up card and clamps scrollTop', () => {
    let state = createInitialChatScrollState();
    state = recordProgrammaticBottomScroll(
      state,
      { scrollTop: 900, scrollHeight: 1400, clientHeight: 500 },
      1000,
    ).nextState;

    // User clicks a follow-up suggestion -> sendPrompt calls engageAutoFollow
    state = engageAutoFollow(
      state,
      { scrollTop: 900, scrollHeight: 1400, clientHeight: 500 },
      1050,
    );

    // React unmounts the 200px follow-up card and adds user/assistant bubble -> scrollHeight shrinks to 1290,
    // browser clamps scrollTop from 900 -> 790 (still pinned at bottom, dist=0) and fires scroll event
    state = applyChatScrollEvent(
      state,
      { scrollTop: 790, scrollHeight: 1290, clientHeight: 500 },
      1070,
    );
    assert.equal(state.autoFollow, true, 'follow-up card unmount clamp must keep autoFollow=true');
  });

  it('does NOT lose auto-follow when streaming Markdown table reflow or thinking box collapse shrinks scrollHeight at bottom', () => {
    let state = createInitialChatScrollState();
    state = recordProgrammaticBottomScroll(
      state,
      { scrollTop: 700, scrollHeight: 1200, clientHeight: 500 },
      1000,
    ).nextState;

    // Well outside programmatic grace window: Markdown table reflow shrinks height by 14px -> browser clamps scrollTop to 686 (dist=0)
    state = applyChatScrollEvent(
      state,
      { scrollTop: 686, scrollHeight: 1186, clientHeight: 500 },
      1500,
    );
    assert.equal(state.autoFollow, true, 'Markdown table reflow clamp at bottom must NOT detach');

    // Thinking box auto-collapses by 160px -> browser clamps scrollTop to 526 (dist=0)
    state = applyChatScrollEvent(
      state,
      { scrollTop: 526, scrollHeight: 1026, clientHeight: 500 },
      1700,
    );
    assert.equal(state.autoFollow, true, 'thinking box collapse clamp at bottom must NOT detach');
  });

  it('does NOT lose auto-follow when clicking jump-to-bottom receives a stale async scroll event', () => {
    let state = createInitialChatScrollState();
    state = detachAutoFollowOnUserIntent(state);
    state = applyChatScrollEvent(
      state,
      { scrollTop: 200, scrollHeight: 1200, clientHeight: 500 },
      1000,
    );
    assert.equal(state.autoFollow, false);

    // User taps "回到底部" at t=1100
    state = engageAutoFollow(
      state,
      { scrollTop: 200, scrollHeight: 1200, clientHeight: 500 },
      1100,
    );
    const step = recordProgrammaticBottomScroll(
      state,
      { scrollTop: 200, scrollHeight: 1200, clientHeight: 500 },
      1100,
    );
    state = step.nextState;

    // A stale async scroll event from before the jump arrives 16ms later reporting scrollTop=200
    state = applyChatScrollEvent(
      state,
      { scrollTop: 200, scrollHeight: 1200, clientHeight: 500 },
      1116,
    );
    assert.equal(
      state.autoFollow,
      true,
      'stale async scroll event during jump-to-bottom grace window must NOT detach autoFollow',
    );
  });

  it('pauses programmatic scrolling during touch hold and never interrupts upward momentum on release', () => {
    let state = createInitialChatScrollState();
    state = recordProgrammaticBottomScroll(
      state,
      { scrollTop: 400, scrollHeight: 900, clientHeight: 500 },
      1000,
    ).nextState;

    // Finger touches down -> pause auto-scroll immediately
    state = markPointerPressStart(state);
    assert.equal(canProgrammaticFollow(state), false);

    // Finger drags downward to view earlier history -> detach auto-follow
    state = detachAutoFollowOnUserIntent(state);
    assert.equal(state.autoFollow, false);

    // Finger lifts while still close to bottom (momentum scroll just starting)
    state = markPointerPressEnd(
      state,
      { scrollTop: 392, scrollHeight: 900, clientHeight: 500 },
      false,
    );
    assert.equal(state.autoFollow, false, 'releasing an upward history flick must stay detached');
    assert.equal(canProgrammaticFollow(state), false);
  });

  it('re-attaches auto-follow when user actively scrolls or drags back to bottom', () => {
    let state = createInitialChatScrollState();
    state = recordProgrammaticBottomScroll(
      state,
      { scrollTop: 500, scrollHeight: 1000, clientHeight: 500 },
      1000,
    ).nextState;

    // User scrolled up to read history
    state = applyChatScrollEvent(
      state,
      { scrollTop: 200, scrollHeight: 1000, clientHeight: 500 },
      1400,
    );
    assert.equal(state.autoFollow, false);
    assert.equal(
      shouldShowJumpToBottom(state, { scrollTop: 200, scrollHeight: 1000, clientHeight: 500 }),
      true,
    );

    // User scrolls downward back within threshold
    const nearBottomTop = 500 - REATTACH_BOTTOM_THRESHOLD_PX + 2;
    state = applyChatScrollEvent(
      state,
      { scrollTop: nearBottomTop, scrollHeight: 1000, clientHeight: 500 },
      1600,
    );
    assert.equal(state.autoFollow, true);
    assert.equal(
      shouldShowJumpToBottom(state, {
        scrollTop: nearBottomTop,
        scrollHeight: 1000,
        clientHeight: 500,
      }),
      false,
    );

    // Touch drag all the way back to bottom and release
    state = detachAutoFollowOnUserIntent(state);
    state = markPointerPressStart(state);
    state = markPointerPressEnd(
      state,
      { scrollTop: 500, scrollHeight: 1000, clientHeight: 500 },
      true,
    );
    assert.equal(state.autoFollow, true);
  });

  it('does not falsely detach when streaming content grows, and does not falsely re-attach when thinking box collapses while detached', () => {
    let state = createInitialChatScrollState();
    state = recordProgrammaticBottomScroll(
      state,
      { scrollTop: 500, scrollHeight: 1000, clientHeight: 500 },
      1000,
    ).nextState;

    // Streaming appends 120px table -> scrollHeight grows while scrollTop stays 500 before next rAF
    state = applyChatScrollEvent(
      state,
      { scrollTop: 500, scrollHeight: 1120, clientHeight: 500 },
      1400,
    );
    assert.equal(state.autoFollow, true, 'content growth alone must not detach auto-follow');

    // User manually scrolls up to 250
    state = applyChatScrollEvent(
      state,
      { scrollTop: 250, scrollHeight: 1120, clientHeight: 500 },
      1600,
    );
    assert.equal(state.autoFollow, false);

    // Thinking section auto-collapses so scrollHeight shrinks to 755 (distanceToBottom drops to 5px)
    state = applyChatScrollEvent(
      state,
      { scrollTop: 250, scrollHeight: 755, clientHeight: 500 },
      1800,
    );
    assert.equal(
      state.autoFollow,
      false,
      'content collapse without user downward scroll must not re-attach auto-follow',
    );
  });

  it('shows jump-to-bottom button only when detached and sufficiently far from bottom, and hides on engage', () => {
    let state = createInitialChatScrollState();
    state = detachAutoFollowOnUserIntent(state);

    assert.equal(
      shouldShowJumpToBottom(state, { scrollTop: 460, scrollHeight: 1000, clientHeight: 500 }),
      false,
    );

    assert.equal(
      shouldShowJumpToBottom(state, { scrollTop: 300, scrollHeight: 1000, clientHeight: 500 }),
      true,
    );

    state = engageAutoFollow(
      state,
      { scrollTop: 300, scrollHeight: 1000, clientHeight: 500 },
      2000,
    );
    assert.equal(state.autoFollow, true);
    assert.equal(
      shouldShowJumpToBottom(state, { scrollTop: 500, scrollHeight: 1000, clientHeight: 500 }),
      false,
    );
  });
});
