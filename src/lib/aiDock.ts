export type AiDockSide = 'right' | 'left';

export const AI_PREFS_VERSION = 3;

export interface AiUserPreferences {
  visible: boolean;
  dockSide: AiDockSide;
  collapsed: boolean;
  verticalRatio: number; // 0.14 - 0.86 of shell height
  enableThinking: boolean;
  prefsVersion?: number;
}

export interface AiLocalChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string;
  thinkingDurationMs?: number;
  status: 'streaming' | 'done' | 'aborted' | 'error';
  errorMessage?: string;
  presetTag?: string;
  webSearched?: boolean;
  webSearchSourceCount?: number;
  createdAt: string;
}

export const DEFAULT_AI_PREFERENCES: AiUserPreferences = {
  visible: false,
  dockSide: 'right',
  collapsed: false,
  verticalRatio: 0.78,
  enableThinking: false,
  prefsVersion: AI_PREFS_VERSION,
};

export const AI_DRAG_THRESHOLD_PX = 6;
export const AI_EDGE_COLLAPSE_OVERSHOOT_PX = 24;
export const AI_EDGE_COLLAPSE_PROXIMITY_PX = 16;
export const AI_FLICK_COLLAPSE_VELOCITY_PX_MS = 0.45;
export const AI_FLICK_MIN_DX_PX = 16;
export const AI_EXPAND_PULL_PX = 24;
export const AI_VERTICAL_MIN_RATIO = 0.16;
export const AI_VERTICAL_MAX_RATIO = 0.84;

export interface PointerSample {
  x: number;
  t: number;
}

export function clampVerticalRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_AI_PREFERENCES.verticalRatio;
  return Math.max(AI_VERTICAL_MIN_RATIO, Math.min(AI_VERTICAL_MAX_RATIO, ratio));
}

export function resolveDockSide(centerX: number, containerWidth: number): AiDockSide {
  if (!Number.isFinite(centerX) || !Number.isFinite(containerWidth) || containerWidth <= 0) {
    return 'right';
  }
  return centerX < containerWidth / 2 ? 'left' : 'right';
}

export function isDragMovement(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) >= AI_DRAG_THRESHOLD_PX;
}

export function computeHorizontalVelocityPxMs(
  samples: PointerSample[],
  nowMs?: number,
): number {
  if (samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  if (nowMs !== undefined && nowMs - last.t > 120) {
    return 0;
  }
  let anchor = samples[samples.length - 2];
  for (let i = samples.length - 2; i >= 0; i--) {
    const candidate = samples[i];
    const dt = last.t - candidate.t;
    if (dt >= 25) {
      anchor = candidate;
      if (dt <= 110) break;
    }
  }
  const dt = last.t - anchor.t;
  if (dt < 8) return 0;
  return (last.x - anchor.x) / dt;
}

export function shouldPreviewEdgeCollapse(params: {
  centerX: number;
  dx: number;
  containerWidth: number;
}): AiDockSide | null {
  const { centerX, dx, containerWidth } = params;
  if (!Number.isFinite(centerX) || !Number.isFinite(containerWidth) || containerWidth <= 0) {
    return null;
  }
  if (centerX >= containerWidth - AI_EDGE_COLLAPSE_PROXIMITY_PX && dx > 4) {
    return 'right';
  }
  if (centerX <= AI_EDGE_COLLAPSE_PROXIMITY_PX && dx < -4) {
    return 'left';
  }
  return null;
}

export function shouldPreviewPullExpand(params: {
  dockSide: AiDockSide;
  dx: number;
}): boolean {
  const { dockSide, dx } = params;
  return dockSide === 'right' ? dx <= -AI_EXPAND_PULL_PX : dx >= AI_EXPAND_PULL_PX;
}

export function shouldCollapseOnEdgeDrag(params: {
  dockSide: AiDockSide;
  dx: number;
  pointerRelativeX: number;
  containerWidth: number;
}): boolean {
  const { dockSide, dx, pointerRelativeX, containerWidth } = params;
  if (dockSide === 'right') {
    return (
      (dx >= AI_EDGE_COLLAPSE_OVERSHOOT_PX && pointerRelativeX >= containerWidth - 26) ||
      (dx > 6 && pointerRelativeX >= containerWidth - AI_EDGE_COLLAPSE_PROXIMITY_PX)
    );
  }
  return (
    (dx <= -AI_EDGE_COLLAPSE_OVERSHOOT_PX && pointerRelativeX <= 26) ||
    (dx < -6 && pointerRelativeX <= AI_EDGE_COLLAPSE_PROXIMITY_PX)
  );
}

export function resolveBallDropGesture(params: {
  currentDockSide: AiDockSide;
  wasCollapsed: boolean;
  endCenterX: number;
  dx: number;
  dy: number;
  velocityX: number;
  containerWidth: number;
}): { dockSide: AiDockSide; collapsed: boolean } {
  const {
    currentDockSide,
    wasCollapsed,
    endCenterX,
    dx,
    dy,
    velocityX,
    containerWidth,
  } = params;

  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return { dockSide: currentDockSide, collapsed: wasCollapsed };
  }

  if (wasCollapsed) {
    const pulledInward = shouldPreviewPullExpand({ dockSide: currentDockSide, dx });
    if (!pulledInward) {
      return { dockSide: currentDockSide, collapsed: true };
    }
    // Pulled out from collapsed tab: expand unless dragged all the way into opposite wall
    if (currentDockSide === 'right' && endCenterX <= AI_EDGE_COLLAPSE_PROXIMITY_PX) {
      return { dockSide: 'left', collapsed: true };
    }
    if (currentDockSide === 'left' && endCenterX >= containerWidth - AI_EDGE_COLLAPSE_PROXIMITY_PX) {
      return { dockSide: 'right', collapsed: true };
    }
    return {
      dockSide: resolveDockSide(endCenterX, containerWidth),
      collapsed: false,
    };
  }

  // Channel 1: Dragged into or past left/right edge zone
  if (endCenterX >= containerWidth - AI_EDGE_COLLAPSE_PROXIMITY_PX && dx > 6) {
    return { dockSide: 'right', collapsed: true };
  }
  if (endCenterX <= AI_EDGE_COLLAPSE_PROXIMITY_PX && dx < -6) {
    return { dockSide: 'left', collapsed: true };
  }

  // Channel 2: Fast horizontal flick toward left or right boundary
  const isHorizontalFlick =
    Math.abs(dx) >= AI_FLICK_MIN_DX_PX && Math.abs(dx) >= Math.abs(dy) * 1.15;

  if (isHorizontalFlick && dx > 0 && velocityX >= AI_FLICK_COLLAPSE_VELOCITY_PX_MS) {
    if (currentDockSide === 'right' || endCenterX >= containerWidth * 0.55) {
      return { dockSide: 'right', collapsed: true };
    }
    return { dockSide: 'right', collapsed: false };
  }

  if (isHorizontalFlick && dx < 0 && velocityX <= -AI_FLICK_COLLAPSE_VELOCITY_PX_MS) {
    if (currentDockSide === 'left' || endCenterX <= containerWidth * 0.45) {
      return { dockSide: 'left', collapsed: true };
    }
    return { dockSide: 'left', collapsed: false };
  }

  return {
    dockSide: resolveDockSide(endCenterX, containerWidth),
    collapsed: false,
  };
}

function prefStorageKey(userId: string): string {
  return `yqhp_ai_prefs_v1_${userId}`;
}

function chatStorageKey(userId: string): string {
  return `yqhp_ai_chat_v1_${userId}`;
}

export function loadAiPreferences(userId: string): AiUserPreferences {
  if (typeof window === 'undefined' || !userId) return { ...DEFAULT_AI_PREFERENCES };
  try {
    const raw = window.localStorage.getItem(prefStorageKey(userId));
    if (!raw) return { ...DEFAULT_AI_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<AiUserPreferences>;
    const parsedVersion = typeof parsed.prefsVersion === 'number' ? parsed.prefsVersion : 1;
    const needsVersionMigration = parsedVersion < AI_PREFS_VERSION;
    const loaded: AiUserPreferences = {
      visible:
        parsedVersion < 2
          ? false
          : typeof parsed.visible === 'boolean'
            ? parsed.visible
            : DEFAULT_AI_PREFERENCES.visible,
      dockSide: parsed.dockSide === 'left' ? 'left' : 'right',
      collapsed:
        typeof parsed.collapsed === 'boolean' ? parsed.collapsed : DEFAULT_AI_PREFERENCES.collapsed,
      verticalRatio: clampVerticalRatio(
        typeof parsed.verticalRatio === 'number'
          ? parsed.verticalRatio
          : DEFAULT_AI_PREFERENCES.verticalRatio,
      ),
      enableThinking:
        parsedVersion < 3
          ? false
          : typeof parsed.enableThinking === 'boolean'
            ? parsed.enableThinking
            : DEFAULT_AI_PREFERENCES.enableThinking,
      prefsVersion: AI_PREFS_VERSION,
    };
    if (needsVersionMigration) {
      saveAiPreferences(userId, loaded);
    }
    return loaded;
  } catch {
    return { ...DEFAULT_AI_PREFERENCES };
  }
}

export function saveAiPreferences(userId: string, prefs: AiUserPreferences): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(
      prefStorageKey(userId),
      JSON.stringify({
        ...prefs,
        verticalRatio: clampVerticalRatio(prefs.verticalRatio),
        prefsVersion: AI_PREFS_VERSION,
      }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadAiChatHistory(userId: string): AiLocalChatMessage[] {
  if (typeof window === 'undefined' || !userId) return [];
  try {
    const raw = window.localStorage.getItem(chatStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m): m is AiLocalChatMessage =>
          m &&
          typeof m.id === 'string' &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.content === 'string',
      )
      .slice(-30)
      .map((m) => ({
        ...m,
        status: m.status === 'streaming' ? 'aborted' : m.status,
      }));
  } catch {
    return [];
  }
}

export function saveAiChatHistory(userId: string, messages: AiLocalChatMessage[]): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const persistable = messages
      .filter((m) => m.status !== 'streaming')
      .slice(-30);
    window.localStorage.setItem(chatStorageKey(userId), JSON.stringify(persistable));
  } catch {
    // Ignore storage quota errors
  }
}
