export interface ComposerInteractionState {
  /** Whether the composer textarea currently has DOM focus. */
  isFocused: boolean;
  /**
   * True during an active pointer/touch press inside the composer footer while already expanded.
   * Shields the expanded toolbar from collapsing when iOS fires textarea `blur` before button `click`.
   */
  isFooterInteracting: boolean;
  /** True while the native OS file/photo picker is open or settling. */
  isPickingImage: boolean;
  /**
   * Explicit expansion latch that survives transient blur during footer button clicks
   * and native photo-picker cancel/return until outside tap, keyboard Done (without draft),
   * or successful submission.
   */
  keepExpanded: boolean;
}

export interface ComposerDraftContext {
  hasText: boolean;
  imageCount: number;
  uploadingImageCount: number;
  hasReplyTarget: boolean;
  aiAssistOpen: boolean;
}

export type ComposerInteractionAction =
  | { type: 'FOCUS' }
  | { type: 'BLUR'; draft: ComposerDraftContext }
  | { type: 'FOOTER_POINTER_DOWN'; draft?: ComposerDraftContext }
  | { type: 'FOOTER_POINTER_RELEASE' }
  | { type: 'OUTSIDE_POINTER_DOWN'; draft: ComposerDraftContext }
  | { type: 'IMAGE_PICK_START' }
  | { type: 'IMAGE_PICK_CHANGE' }
  | { type: 'IMAGE_PICK_CANCEL' }
  | { type: 'SUBMIT_SUCCESS' }
  | { type: 'RESET' };

export const INITIAL_COMPOSER_INTERACTION_STATE: ComposerInteractionState = {
  isFocused: false,
  isFooterInteracting: false,
  isPickingImage: false,
  keepExpanded: false,
};

export function createInitialComposerInteractionState(): ComposerInteractionState {
  return { ...INITIAL_COMPOSER_INTERACTION_STATE };
}

export function hasComposerDraft(draft: ComposerDraftContext): boolean {
  return (
    draft.hasText ||
    draft.imageCount > 0 ||
    draft.uploadingImageCount > 0 ||
    draft.hasReplyTarget ||
    draft.aiAssistOpen
  );
}

export function isComposerExpandedState(
  state: ComposerInteractionState,
  draft: ComposerDraftContext,
): boolean {
  return (
    state.isFocused ||
    state.isFooterInteracting ||
    state.isPickingImage ||
    state.keepExpanded ||
    hasComposerDraft(draft)
  );
}

export function shouldBlockOverlayDismiss(
  state: Pick<ComposerInteractionState, 'isPickingImage'>,
  busy: { submitting?: boolean; uploadingImageCount?: number } = {},
): boolean {
  return Boolean(
    state.isPickingImage || busy.submitting || (busy.uploadingImageCount ?? 0) > 0,
  );
}

/**
 * Pure finite state machine governing the comment composer's expansion & touch-blur resilience.
 */
export function composerInteractionReducer(
  state: ComposerInteractionState,
  action: ComposerInteractionAction,
): ComposerInteractionState {
  switch (action.type) {
    case 'FOCUS':
      if (state.isFocused && state.keepExpanded) return state;
      return {
        ...state,
        isFocused: true,
        keepExpanded: true,
      };

    case 'FOOTER_POINTER_DOWN': {
      // Only engage the blur-shield when the composer is already expanded so tapping
      // collapsed-mode controls (e.g. collapsed anonymous/image buttons) never shifts layout before click.
      const alreadyExpanded =
        state.isFocused ||
        state.keepExpanded ||
        state.isPickingImage ||
        (action.draft ? hasComposerDraft(action.draft) : false);
      if (!alreadyExpanded) return state;
      if (state.isFooterInteracting && state.keepExpanded) return state;
      return {
        ...state,
        isFooterInteracting: true,
        keepExpanded: true,
      };
    }

    case 'FOOTER_POINTER_RELEASE':
      if (!state.isFooterInteracting) return state;
      return {
        ...state,
        isFooterInteracting: false,
      };

    case 'BLUR': {
      // Protect expanded toolbar during footer button tap (iOS fires blur before click)
      // and throughout native image picking.
      if (state.isFooterInteracting || state.isPickingImage) {
        if (!state.isFocused && state.keepExpanded) return state;
        return {
          ...state,
          isFocused: false,
          keepExpanded: true,
        };
      }
      const nextKeepExpanded = hasComposerDraft(action.draft);
      if (!state.isFocused && state.keepExpanded === nextKeepExpanded) return state;
      return {
        ...state,
        isFocused: false,
        keepExpanded: nextKeepExpanded,
      };
    }

    case 'OUTSIDE_POINTER_DOWN': {
      // Never collapse while the OS photo picker is open.
      if (state.isPickingImage) return state;
      // While focused (e.g. scrolling the comment list with keyboard open), keep expanded
      // and simply clear any lingering footer interaction flag.
      if (state.isFocused) {
        if (!state.isFooterInteracting) return state;
        return {
          ...state,
          isFooterInteracting: false,
        };
      }
      const nextKeepExpanded = hasComposerDraft(action.draft);
      if (!state.isFooterInteracting && state.keepExpanded === nextKeepExpanded) {
        return state;
      }
      return {
        ...state,
        isFooterInteracting: false,
        keepExpanded: nextKeepExpanded,
      };
    }

    case 'IMAGE_PICK_START':
      return {
        ...state,
        isPickingImage: true,
        isFooterInteracting: false,
        keepExpanded: true,
      };

    case 'IMAGE_PICK_CHANGE':
      return {
        ...state,
        isPickingImage: false,
        isFooterInteracting: false,
        keepExpanded: true,
      };

    case 'IMAGE_PICK_CANCEL':
      // Stay expanded after canceling the photo picker so the composer never flash-closes
      // in the user's face; tapping outside without draft will collapse it cleanly.
      return {
        ...state,
        isPickingImage: false,
        isFooterInteracting: false,
        keepExpanded: true,
      };

    case 'SUBMIT_SUCCESS':
    case 'RESET':
      if (
        !state.isFocused &&
        !state.isFooterInteracting &&
        !state.isPickingImage &&
        !state.keepExpanded
      ) {
        return state;
      }
      return createInitialComposerInteractionState();
  }
}
