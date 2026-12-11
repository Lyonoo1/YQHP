import test from 'node:test';
import assert from 'node:assert/strict';
import {
  composerInteractionReducer,
  createInitialComposerInteractionState,
  isComposerExpandedState,
  shouldBlockOverlayDismiss,
  type ComposerDraftContext,
} from './composerState';

const EMPTY_DRAFT: ComposerDraftContext = {
  hasText: false,
  imageCount: 0,
  uploadingImageCount: 0,
  hasReplyTarget: false,
  aiAssistOpen: false,
};

test('footer button tap shields expanded composer when iOS fires blur before click', () => {
  let state = createInitialComposerInteractionState();
  state = composerInteractionReducer(state, { type: 'FOCUS' });
  assert.equal(isComposerExpandedState(state, EMPTY_DRAFT), true);

  // User taps 配图 / 匿名 / 发送 inside expanded footer: pointerdown -> iOS textarea blur -> click -> pointer release
  state = composerInteractionReducer(state, {
    type: 'FOOTER_POINTER_DOWN',
    draft: EMPTY_DRAFT,
  });
  state = composerInteractionReducer(state, { type: 'BLUR', draft: EMPTY_DRAFT });

  // Must stay expanded so the expanded button row is NEVER unmounted before click fires
  assert.equal(state.isFocused, false);
  assert.equal(state.keepExpanded, true);
  assert.equal(isComposerExpandedState(state, EMPTY_DRAFT), true);

  state = composerInteractionReducer(state, { type: 'FOOTER_POINTER_RELEASE' });
  assert.equal(isComposerExpandedState(state, EMPTY_DRAFT), true);
});

test('image picking keeps composer expanded and blocks overlay dismiss across pick, upload, and cancel', () => {
  let state = createInitialComposerInteractionState();
  state = composerInteractionReducer(state, { type: 'FOCUS' });
  state = composerInteractionReducer(state, { type: 'FOOTER_POINTER_DOWN', draft: EMPTY_DRAFT });
  state = composerInteractionReducer(state, { type: 'BLUR', draft: EMPTY_DRAFT });
  state = composerInteractionReducer(state, { type: 'IMAGE_PICK_START' });

  assert.equal(state.isPickingImage, true);
  assert.equal(isComposerExpandedState(state, EMPTY_DRAFT), true);
  assert.equal(shouldBlockOverlayDismiss(state), true);

  // Stray outside pointerdown while OS picker is open must not collapse composer
  state = composerInteractionReducer(state, {
    type: 'OUTSIDE_POINTER_DOWN',
    draft: EMPTY_DRAFT,
  });
  assert.equal(isComposerExpandedState(state, EMPTY_DRAFT), true);

  // User cancels photo picker -> overlay dismiss unlocks, composer stays open (no flash-close)
  state = composerInteractionReducer(state, { type: 'IMAGE_PICK_CANCEL' });
  assert.equal(state.isPickingImage, false);
  assert.equal(shouldBlockOverlayDismiss(state), false);
  assert.equal(isComposerExpandedState(state, EMPTY_DRAFT), true);

  // Tapping outside footer without draft now collapses cleanly
  state = composerInteractionReducer(state, {
    type: 'OUTSIDE_POINTER_DOWN',
    draft: EMPTY_DRAFT,
  });
  assert.equal(isComposerExpandedState(state, EMPTY_DRAFT), false);
});

test('overlay dismiss stays blocked during image upload and comment submission', () => {
  let state = createInitialComposerInteractionState();
  state = composerInteractionReducer(state, { type: 'IMAGE_PICK_START' });
  assert.equal(shouldBlockOverlayDismiss(state), true);

  state = composerInteractionReducer(state, { type: 'IMAGE_PICK_CHANGE' });
  assert.equal(shouldBlockOverlayDismiss(state, { uploadingImageCount: 1 }), true);
  assert.equal(shouldBlockOverlayDismiss(state, { submitting: true }), true);
  assert.equal(shouldBlockOverlayDismiss(state, { submitting: false, uploadingImageCount: 0 }), false);
});

test('keyboard Done blur collapses only when there is no draft or image', () => {
  let state = createInitialComposerInteractionState();
  state = composerInteractionReducer(state, { type: 'FOCUS' });

  // Blur with empty draft collapses cleanly
  const collapsed = composerInteractionReducer(state, { type: 'BLUR', draft: EMPTY_DRAFT });
  assert.equal(isComposerExpandedState(collapsed, EMPTY_DRAFT), false);

  // Blur with draft text or image keeps expanded
  const textDraft: ComposerDraftContext = { ...EMPTY_DRAFT, hasText: true };
  const keptWithText = composerInteractionReducer(state, { type: 'BLUR', draft: textDraft });
  assert.equal(isComposerExpandedState(keptWithText, textDraft), true);

  const imgDraft: ComposerDraftContext = { ...EMPTY_DRAFT, imageCount: 1 };
  const keptWithImg = composerInteractionReducer(state, { type: 'BLUR', draft: imgDraft });
  assert.equal(isComposerExpandedState(keptWithImg, imgDraft), true);
});

test('scrolling comment list outside footer while textarea stays focused never collapses composer', () => {
  let state = createInitialComposerInteractionState();
  state = composerInteractionReducer(state, { type: 'FOCUS' });
  state = composerInteractionReducer(state, {
    type: 'OUTSIDE_POINTER_DOWN',
    draft: EMPTY_DRAFT,
  });
  assert.equal(state.isFocused, true);
  assert.equal(isComposerExpandedState(state, EMPTY_DRAFT), true);
});

test('tapping collapsed footer controls does not prematurely expand before click', () => {
  const initial = createInitialComposerInteractionState();
  const next = composerInteractionReducer(initial, {
    type: 'FOOTER_POINTER_DOWN',
    draft: EMPTY_DRAFT,
  });
  assert.equal(next, initial);
  assert.equal(isComposerExpandedState(next, EMPTY_DRAFT), false);
});

test('submit success resets composer state completely', () => {
  let state = createInitialComposerInteractionState();
  state = composerInteractionReducer(state, { type: 'FOCUS' });
  state = composerInteractionReducer(state, { type: 'SUBMIT_SUCCESS' });
  assert.deepEqual(state, createInitialComposerInteractionState());
  assert.equal(isComposerExpandedState(state, EMPTY_DRAFT), false);
});
