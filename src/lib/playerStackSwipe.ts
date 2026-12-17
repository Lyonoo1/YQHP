export const IOS_STACK_EASE_CSS = 'cubic-bezier(0.32, 0.72, 0, 1)';
export const IOS_FLICK_DECEL_EASE_CSS = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** 左侧宽容边缘区宽度（px）：在此区域起手允许更大斜角触发返回 */
export const BACK_SWIPE_LEFT_EDGE_ZONE_PX = 40;
/** 拦截 iOS Safari / 微信原生边缘后退的物理窄边（px） */
export const BACK_SWIPE_NATIVE_GUARD_PX = 22;

const EDGE_LOCK_PX = 6;
const EDGE_AXIS_RATIO = 1.15; // <= ~41°

const BODY_LOCK_PX = 8;
const BODY_AXIS_RATIO = 1.58; // <= ~32.3°，防止单手大拇指弧线刷长评论误触
const BODY_VERTICAL_CANCEL_RATIO = 0.72; // |dy| >= dx * 0.72 (~35.7°) 立即放行垂直滚动

const VELOCITY_WINDOW_MS = 75;
const STATIONARY_RELEASE_DECAY_MS = 65;

const FLICK_MIN_OFFSET_PX = 22;
const FLICK_MIN_VELOCITY_PX_PER_MS = 0.25;
const POP_DISTANCE_RATIO = 0.3;
const REGRET_PUSH_LEFT_VELOCITY = -0.12;

export type BackSwipeAxis = 'horizontal' | 'cancel' | null;

export interface BackSwipeSample {
  x: number;
  t: number;
}

export interface BackSwipeReleaseInput {
  offsetPx: number;
  width: number;
  velocityPxPerMs: number;
  cancelled: boolean;
}

export interface BackSwipeReleasePlan {
  shouldPop: boolean;
  durationMs: number;
  easing: string;
}

/**
 * 分区判定手势锁定方向：
 * - 左边缘 40px 内：宽容角度（约 41°）即可锁死水平返回；
 * - 屏幕中部区域：严格要求 <= 32.3° 明确横向右滑，一旦检测到纵向分量占优立即返回 'cancel' 交还原生 120Hz 垂直滚动。
 */
export function resolveBackSwipeAxis(
  dx: number,
  dy: number,
  relStartX: number,
): BackSwipeAxis {
  const absY = Math.abs(dy);
  const isLeftEdge = relStartX <= BACK_SWIPE_LEFT_EDGE_ZONE_PX;

  if (isLeftEdge) {
    if (dx < -4 || (absY >= 10 && absY > Math.max(0, dx))) {
      return 'cancel';
    }
    if (dx >= EDGE_LOCK_PX && dx > absY * EDGE_AXIS_RATIO) {
      return 'horizontal';
    }
    return null;
  }

  if (dx < -5) {
    return 'cancel';
  }
  if (absY >= BODY_LOCK_PX && absY >= Math.max(0, dx) * BODY_VERTICAL_CANCEL_RATIO) {
    return 'cancel';
  }
  if (dx >= BODY_LOCK_PX && dx >= absY * BODY_AXIS_RATIO) {
    return 'horizontal';
  }
  return null;
}

/**
 * 在达到 6~8px 正式锁轴前的第 1~2 个 touchmove 采样帧（dx >= 3px 且明显水平向右），
 * 提前对 touchmove 调用 preventDefault，防止 iOS WebKit 垂直滚动器抢先接管导致后续 e.cancelable 变为 false。
 */
export function shouldPreLockHorizontalTouchMove(
  dx: number,
  dy: number,
  relStartX: number,
): boolean {
  if (dx < 3) return false;
  const absY = Math.abs(dy);
  const ratio = relStartX <= BACK_SWIPE_LEFT_EDGE_ZONE_PX ? 1.15 : 1.65;
  return dx >= absY * ratio;
}

/**
 * 扣除锁轴瞬间的起始死区位移 `engageDx`，确保第一帧从 `startOffsetPx`（静止时为 0px）无缝起步，彻底消除 8~12px 瞬移跳变。
 */
export function computeBackSwipeDragPx(
  rawDx: number,
  engageDx: number,
  startOffsetPx: number,
  width: number,
): number {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 390;
  const next = startOffsetPx + (rawDx - engageDx);
  return Math.round(Math.max(0, Math.min(safeWidth, next)));
}

/**
 * 计算离手瞬时水平速度（px/ms）：
 * - 采用末尾 75ms 滑动窗口；
 * - 若手指在屏幕上停顿超过 65ms 后才抬起（无新移动采样），速度自动衰减为 0，杜绝「快划后停住再松手仍误触发飞出」。
 */
export function computeBackSwipeReleaseVelocity(
  samples: ReadonlyArray<BackSwipeSample>,
  releaseX?: number,
  releaseTimeMs?: number,
): number {
  if (samples.length === 0) return 0;
  const lastSample = samples[samples.length - 1];

  if (
    typeof releaseTimeMs === 'number' &&
    Number.isFinite(releaseTimeMs) &&
    releaseTimeMs - lastSample.t > STATIONARY_RELEASE_DECAY_MS
  ) {
    return 0;
  }

  if (samples.length < 2) {
    if (
      typeof releaseX === 'number' &&
      typeof releaseTimeMs === 'number' &&
      releaseTimeMs > lastSample.t
    ) {
      return (releaseX - lastSample.x) / (releaseTimeMs - lastSample.t);
    }
    return 0;
  }

  const endX =
    typeof releaseX === 'number' &&
    typeof releaseTimeMs === 'number' &&
    releaseTimeMs >= lastSample.t &&
    Math.abs(releaseX - lastSample.x) <= 48
      ? releaseX
      : lastSample.x;
  const endT =
    typeof releaseTimeMs === 'number' && releaseTimeMs > lastSample.t
      ? releaseTimeMs
      : lastSample.t;

  let anchor = samples[0];
  for (let i = samples.length - 1; i >= 0; i -= 1) {
    anchor = samples[i];
    if (endT - anchor.t >= VELOCITY_WINDOW_MS) {
      break;
    }
  }

  const dt = endT - anchor.t;
  if (dt <= 0) return 0;
  return (endX - anchor.x) / dt;
}

/**
 * 微信级松手决策与初速度连续过渡参数：
 * - 往左回推（velocity <= -0.12 px/ms）随时反悔取消返回；
 * - 轻拂（位移 >= 22px 且速度 >= 0.25 px/ms）或慢拖过 30% 屏宽触发返回；
 * - 过渡时长随离手真实速度动态收缩，快划用高速减速曲线一气呵成飞出，杜绝「松手踩刹车」。
 */
export function resolveBackSwipeRelease({
  offsetPx,
  width,
  velocityPxPerMs,
  cancelled,
}: BackSwipeReleaseInput): BackSwipeReleasePlan {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 390;
  const progress = Math.min(1, Math.max(0, offsetPx / safeWidth));

  const pushedBackLeft = velocityPxPerMs <= REGRET_PUSH_LEFT_VELOCITY;
  const isFlickPop =
    offsetPx >= FLICK_MIN_OFFSET_PX && velocityPxPerMs >= FLICK_MIN_VELOCITY_PX_PER_MS;
  const isDistancePop = !pushedBackLeft && progress >= POP_DISTANCE_RATIO;
  const shouldPop = !cancelled && !pushedBackLeft && (isFlickPop || isDistancePop);

  if (shouldPop) {
    const remRatio = Math.max(0, 1 - progress);
    const baseMs = 115 + remRatio * 145; // 静止点击 260ms，拖过 35% 约 209ms
    const extraSpeed = Math.max(0, velocityPxPerMs - 0.2);
    const speedScaledMs = baseMs / (1 + extraSpeed * 0.55);
    const durationMs = Math.round(Math.max(105, Math.min(260, speedScaledMs)));
    const easing = velocityPxPerMs >= 0.55 ? IOS_FLICK_DECEL_EASE_CSS : IOS_STACK_EASE_CSS;
    return { shouldPop: true, durationMs, easing };
  }

  const backSpeed = Math.max(0, -velocityPxPerMs - 0.15);
  const baseSnapMs = 125 + progress * 135;
  const snapMs = Math.round(Math.max(110, Math.min(245, baseSnapMs / (1 + backSpeed * 0.4))));
  return {
    shouldPop: false,
    durationMs: snapMs,
    easing: IOS_STACK_EASE_CSS,
  };
}
