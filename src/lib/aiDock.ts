export type AiDockSide = 'right' | 'left';

export interface AiUserPreferences {
  visible: boolean;
  dockSide: AiDockSide;
  collapsed: boolean;
  verticalRatio: number; // 0.14 - 0.86 of shell height
  enableThinking: boolean;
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
  createdAt: string;
}

export const DEFAULT_AI_PREFERENCES: AiUserPreferences = {
  visible: true,
  dockSide: 'right',
  collapsed: false,
  verticalRatio: 0.78,
  enableThinking: true,
};

export const AI_DRAG_THRESHOLD_PX = 6;
export const AI_EDGE_COLLAPSE_OVERSHOOT_PX = 24;
export const AI_VERTICAL_MIN_RATIO = 0.16;
export const AI_VERTICAL_MAX_RATIO = 0.84;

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

export function shouldCollapseOnEdgeDrag(params: {
  dockSide: AiDockSide;
  dx: number;
  pointerRelativeX: number;
  containerWidth: number;
}): boolean {
  const { dockSide, dx, pointerRelativeX, containerWidth } = params;
  if (dockSide === 'right') {
    return dx >= AI_EDGE_COLLAPSE_OVERSHOOT_PX && pointerRelativeX >= containerWidth - 26;
  }
  return dx <= -AI_EDGE_COLLAPSE_OVERSHOOT_PX && pointerRelativeX <= 26;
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
    return {
      visible: typeof parsed.visible === 'boolean' ? parsed.visible : DEFAULT_AI_PREFERENCES.visible,
      dockSide: parsed.dockSide === 'left' ? 'left' : 'right',
      collapsed:
        typeof parsed.collapsed === 'boolean' ? parsed.collapsed : DEFAULT_AI_PREFERENCES.collapsed,
      verticalRatio: clampVerticalRatio(
        typeof parsed.verticalRatio === 'number'
          ? parsed.verticalRatio
          : DEFAULT_AI_PREFERENCES.verticalRatio,
      ),
      enableThinking:
        typeof parsed.enableThinking === 'boolean'
          ? parsed.enableThinking
          : DEFAULT_AI_PREFERENCES.enableThinking,
    };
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
