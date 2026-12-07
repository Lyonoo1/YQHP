export type PullRefreshPhase = 'idle' | 'pulling' | 'ready' | 'refreshing' | 'done';

export const PULL_ACTIVATION_PX = 8;
export const PULL_THRESHOLD_PX = 68;
export const PULL_MAX_PX = 112;
export const PULL_REFRESHING_HEIGHT_PX = 58;
export const MIN_REFRESH_DURATION_MS = 450;
export const REFRESH_DONE_DURATION_MS = 420;
export const WATER_DROP_SVG_WIDTH = 160;
export const WATER_DROP_CENTER_X = WATER_DROP_SVG_WIDTH / 2;

export interface WaterDropGeometry {
  /** 0..1 归一化下拉进度（达到阈值时为 1） */
  progress: number;
  /** 是否已达到拉断/松手刷新阈值 */
  detached: boolean;
  /** 顶部黏连水滴 SVG 路径（attached 阶段） */
  attachedPathD: string;
  /** 独立水滴 SVG 路径（detached / refreshing / done 阶段） */
  detachedPathD: string;
  /** 顶部红边回弹残留弯月面路径（detached 瞬间柔和收口） */
  meniscusPathD: string;
  /** 水滴主体圆心 Y 坐标 */
  bulbCenterY: number;
  /** 水滴主体半径 */
  bulbRadius: number;
  /** 内部刷新图标旋转角度（deg） */
  iconRotationDeg: number;
  /** 水滴透明度 */
  opacity: number;
  /** 水滴内部图标透明度 */
  iconOpacity: number;
  /** 提示文案 Y 坐标 */
  labelTopY: number;
  /** 提示文案透明度 */
  labelOpacity: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 判断手势位移是否应激活纵向向下拉刷新（过滤水平滑动、向上滚动和轻微抖动）。
 */
export function shouldActivatePullGesture(
  dx: number,
  dy: number,
  scrollTop: number,
): boolean {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(scrollTop)) {
    return false;
  }
  if (scrollTop > 1) return false;
  if (dy < PULL_ACTIVATION_PX) return false;
  return dy > Math.abs(dx) * 1.2;
}

/**
 * 橡皮筋阻尼函数：前段轻盈跟手，越过阈值后逐渐增大阻力并渐近上限 PULL_MAX_PX。
 */
export function computeDampedPull(
  rawDy: number,
  maxPull: number = PULL_MAX_PX,
): number {
  if (!Number.isFinite(rawDy) || rawDy <= 0) return 0;
  const safeMax = Number.isFinite(maxPull) && maxPull > 0 ? maxPull : PULL_MAX_PX;
  // 渐近阻尼：y = max * (1 - exp(-raw / (max * 1.38)))
  // 在 rawDy = 140px 时约 70px（手感自然，不飘也不费劲）
  const damped = safeMax * (1 - Math.exp(-rawDy / (safeMax * 1.38)));
  return round2(clamp(damped, 0, safeMax));
}

/**
 * 根据当前阻尼位移与阶段判断松手后或拖动中的刷新状态。
 */
export function resolvePullPhase(
  dampedDistance: number,
  threshold: number = PULL_THRESHOLD_PX,
): 'idle' | 'pulling' | 'ready' {
  if (!Number.isFinite(dampedDistance) || dampedDistance <= 0.5) return 'idle';
  return dampedDistance >= threshold ? 'ready' : 'pulling';
}

/**
 * 生成独立的饱满水滴（顶部微尖、底部圆润）SVG 路径，圆心位于 (cx, cy)，半径为 r。
 */
export function buildTeardropPath(cx: number, cy: number, r: number): string {
  const safeR = Math.max(2, r);
  const tipY = round2(cy - safeR * 1.42);
  const leftX = round2(cx - safeR);
  const rightX = round2(cx + safeR);
  const midY = round2(cy);
  const ctrlTipY = round2(cy - safeR * 0.96);
  const ctrlSideY = round2(cy - safeR * 0.52);

  return [
    `M ${round2(cx)} ${tipY}`,
    `C ${round2(cx - safeR * 0.28)} ${ctrlTipY}, ${leftX} ${ctrlSideY}, ${leftX} ${midY}`,
    `A ${round2(safeR)} ${round2(safeR)} 0 0 0 ${rightX} ${midY}`,
    `C ${rightX} ${ctrlSideY}, ${round2(cx + safeR * 0.28)} ${ctrlTipY}, ${round2(cx)} ${tipY}`,
    'Z',
  ].join(' ');
}

/**
 * 计算粘性水滴下拉几何参数：
 * - attached（未到阈值）：顶部水平切线无缝衔接红条底边，中间纤细水颈随下拉渐细，底部为饱满水球；
 * - detached（已到阈值 / 刷新中 / 已完成）：水颈拉断，收束为独立饱满水滴。
 */
export function computeWaterDropGeometry(
  pullDistance: number,
  phase: PullRefreshPhase,
  threshold: number = PULL_THRESHOLD_PX,
): WaterDropGeometry {
  const safePull = Math.max(0, Number.isFinite(pullDistance) ? pullDistance : 0);
  const safeThreshold = Math.max(24, Number.isFinite(threshold) ? threshold : PULL_THRESHOLD_PX);
  const progress = clamp(safePull / safeThreshold, 0, 1);
  const cx = WATER_DROP_CENTER_X;

  const detached = phase === 'ready' || phase === 'refreshing' || phase === 'done';

  // 刷新中与完成态固定收敛在 58px 刷新槽的黄金位置
  if (phase === 'refreshing' || phase === 'done') {
    const bulbRadius = 11.8;
    const bulbCenterY = 23.5;
    return {
      progress: 1,
      detached: true,
      attachedPathD: '',
      detachedPathD: buildTeardropPath(cx, bulbCenterY, bulbRadius),
      meniscusPathD: '',
      bulbCenterY,
      bulbRadius,
      iconRotationDeg: 180,
      opacity: 1,
      iconOpacity: 1,
      labelTopY: 40,
      labelOpacity: 1,
    };
  }

  // 刚拉出来的小距离下让水滴平滑浮现，始终保留在已拉开的可视区域内
  const opacity = clamp((safePull - 2) / 14, 0, 1);

  if (detached) {
    // 越过阈值：水滴拉断，呈现饱满独立水滴，随额外下拉微微下沉
    const extraPull = Math.max(0, safePull - safeThreshold);
    const bulbRadius = round2(clamp(14.2 - extraPull * 0.015, 13.4, 14.5));
    const bulbCenterY = round2(clamp(28 + extraPull * 0.32, 26, 42));
    // 顶部残留的极浅红边水膜（随拉断距离迅速回缩）
    const residualDepth = round2(clamp(5.5 - extraPull * 0.14, 0, 5.5));
    const residualHalfW = round2(clamp(16 - extraPull * 0.25, 6, 16));
    const meniscusPathD =
      residualDepth > 0.4
        ? `M ${round2(cx - residualHalfW)} 0 Q ${round2(cx)} ${round2(residualDepth * 2)} ${round2(cx + residualHalfW)} 0 Z`
        : '';

    return {
      progress: 1,
      detached: true,
      attachedPathD: '',
      detachedPathD: buildTeardropPath(cx, bulbCenterY, bulbRadius),
      meniscusPathD,
      bulbCenterY,
      bulbRadius,
      iconRotationDeg: 180,
      opacity: 1,
      iconOpacity: 1,
      labelTopY: round2(bulbCenterY + bulbRadius + 7),
      labelOpacity: 1,
    };
  }

  // Pulling（粘性拉伸阶段）
  // 球体半径先舒展增大，接近拉断时微收蓄力
  const growRatio = clamp(progress / 0.62, 0, 1);
  const tensionShrink = clamp((progress - 0.62) / 0.38, 0, 1);
  const rawRadius = 5.5 + growRatio * 9.3 - tensionShrink * 1.1;
  // 确保水球底部永远不超出已拉开的空白高度
  const maxFitRadius = Math.max(3.5, safePull * 0.36);
  const bulbRadius = round2(clamp(Math.min(rawRadius, maxFitRadius), 3.5, 14.8));

  // 水球圆心随下拉位移下移，预留底部提示文字空间
  const targetCy = Math.min(safePull * 0.52, Math.max(bulbRadius + 2, safePull - bulbRadius - 18));
  const bulbCenterY = round2(Math.max(bulbRadius + 1.5, targetCy));

  // 顶部与红条无缝衔接的宽弯月面半宽：随拉伸略微收窄
  const meniscusHalfW = round2(clamp(bulbRadius * (2.25 - progress * 0.62), bulbRadius * 1.15, 34));
  // 中间水颈半宽：前期圆润，临近阈值迅速收细到 2.4px 形成拉断张力
  const neckFactor = 0.86 - Math.pow(progress, 1.35) * 0.68;
  const neckHalfW = round2(clamp(bulbRadius * neckFactor, 2.3, bulbRadius * 0.9));
  const waistY = round2(clamp(bulbCenterY * (0.44 + progress * 0.08), 1.5, Math.max(2, bulbCenterY - bulbRadius * 0.45)));

  const leftTopX = round2(cx - meniscusHalfW);
  const rightTopX = round2(cx + meniscusHalfW);
  const leftWaistX = round2(cx - neckHalfW);
  const rightWaistX = round2(cx + neckHalfW);
  const leftBulbX = round2(cx - bulbRadius);
  const rightBulbX = round2(cx + bulbRadius);

  const topCtrlOffset = round2(meniscusHalfW * 0.38);
  const waistTopCtrlY = round2(waistY * 0.38);
  const waistBotCtrlY = round2(waistY + (bulbCenterY - waistY) * 0.46);
  const bulbShoulderCtrlY = round2(bulbCenterY - bulbRadius * 0.56);

  // 全程切线连续（顶部水平、腰部垂直、球赤道垂直）的粘性水滴封闭路径
  const attachedPathD =
    safePull <= 1
      ? ''
      : [
          `M ${leftTopX} 0`,
          `C ${round2(cx - topCtrlOffset)} 0, ${leftWaistX} ${waistTopCtrlY}, ${leftWaistX} ${waistY}`,
          `C ${leftWaistX} ${waistBotCtrlY}, ${leftBulbX} ${bulbShoulderCtrlY}, ${leftBulbX} ${bulbCenterY}`,
          `A ${bulbRadius} ${bulbRadius} 0 0 0 ${rightBulbX} ${bulbCenterY}`,
          `C ${rightBulbX} ${bulbShoulderCtrlY}, ${rightWaistX} ${waistBotCtrlY}, ${rightWaistX} ${waistY}`,
          `C ${rightWaistX} ${waistTopCtrlY}, ${round2(cx + topCtrlOffset)} 0, ${rightTopX} 0`,
          'Z',
        ].join(' ');

  const iconOpacity = round2(clamp((progress - 0.28) / 0.35, 0, 1));
  const iconRotationDeg = round2(progress * 180);
  const labelTopY = round2(bulbCenterY + bulbRadius + 6);
  const labelOpacity = round2(clamp((safePull - 30) / 18, 0, 1));

  return {
    progress: round2(progress),
    detached: false,
    attachedPathD,
    detachedPathD: buildTeardropPath(cx, bulbCenterY, bulbRadius),
    meniscusPathD: '',
    bulbCenterY,
    bulbRadius,
    iconRotationDeg,
    opacity: round2(opacity),
    iconOpacity,
    labelTopY,
    labelOpacity,
  };
}
