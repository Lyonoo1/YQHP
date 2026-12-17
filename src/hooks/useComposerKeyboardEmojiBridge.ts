import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  computeComposerViewportPlacement,
  detectViewportEnvironment,
  KEYBOARD_HEIGHT_THRESHOLD_PX,
} from '../lib/visualViewport';
import {
  useIOSAccessoryInsetRecovered,
  useIOSFilePickerOpened,
  useSafariViewportExcludesAccessory,
  useWeChatViewportExcludesAccessory,
  type ViewportLockMetrics,
} from './useVisualViewportLock';
import { isEditableActiveElement } from './useWeChatKeyboardScrollReset';

const KEYBOARD_HEIGHT_STORAGE_KEY = 'yqhp:composer-kb-height:v1';
export const DEFAULT_EMOJI_DRAWER_HEIGHT_PX = 260;
const MIN_EMOJI_DRAWER_HEIGHT_PX = 232;
const MAX_EMOJI_DRAWER_HEIGHT_PX = 360;
const KEYBOARD_HANDOFF_FALLBACK_MS = 280;
const DRAWER_TRANSITION_CSS = 'height 240ms cubic-bezier(0.32, 0.72, 0, 1)';

let cachedKeyboardHeightPx: number | null = null;

function clampDrawerHeight(height: number): number {
  if (!Number.isFinite(height) || height <= 0) return DEFAULT_EMOJI_DRAWER_HEIGHT_PX;
  return Math.min(
    MAX_EMOJI_DRAWER_HEIGHT_PX,
    Math.max(MIN_EMOJI_DRAWER_HEIGHT_PX, Math.round(height)),
  );
}

function readRememberedKeyboardHeight(): number {
  if (cachedKeyboardHeightPx !== null) return cachedKeyboardHeightPx;
  try {
    const raw =
      typeof localStorage !== 'undefined' ? localStorage.getItem(KEYBOARD_HEIGHT_STORAGE_KEY) : null;
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= MIN_EMOJI_DRAWER_HEIGHT_PX) {
      cachedKeyboardHeightPx = clampDrawerHeight(parsed);
      return cachedKeyboardHeightPx;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_EMOJI_DRAWER_HEIGHT_PX;
}

function saveRememberedKeyboardHeight(height: number): number {
  const clamped = clampDrawerHeight(height);
  cachedKeyboardHeightPx = clamped;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(KEYBOARD_HEIGHT_STORAGE_KEY, String(clamped));
    }
  } catch {
    // ignore storage errors
  }
  return clamped;
}

function isLikelySoftKeyboardDevice(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) return true;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(pointer: coarse)').matches;
  }
  return false;
}

export interface ComposerKeyboardEmojiBridge {
  /** 逻辑上是否处于表情模式（决定底部工具栏显示「键盘」还是「笑脸」图标） */
  emojiActive: boolean;
  /** 抽屉视觉是否处于展开/过渡占位态（用于内容区显隐与懒加载表情包） */
  drawerVisible: boolean;
  /** 抽屉是否曾经打开过（用于预挂载保活与避免首次冷请求） */
  drawerActivated: boolean;
  /** 抽屉外层壳 DOM 引用：由单源 rAF 直接原子写高度，消除 React 重渲染延迟闪动 */
  drawerShellRef: React.RefObject<HTMLDivElement | null>;
  /** 抽屉内容区固定高度（防止高度过渡时内部网格挤压跳动） */
  targetDrawerHeightPx: number;
  /** 输入区容器的底部内边距 */
  composerPaddingBottom: string;
  /** 同步响应 BottomSheetModal 的键盘开合边沿 */
  onKeyboardChange: (open: boolean) => void;
  /** 同一 rAF 帧内同步响应 BottomSheetModal 的实时视口指标（零重渲染原子补位） */
  onViewportMetrics: (metrics: ViewportLockMetrics) => void;
  /** 切换到表情模式 */
  openEmoji: () => void;
  /** 从表情模式切回键盘模式 */
  switchToKeyboard: () => void;
}

/**
 * 微信 / 小红书原生级「键盘 ↔ 表情柜」零闪动原子接管状态机：
 * - 单一视口数据源：完全复用 BottomSheetModal/useVisualViewportLock 的同帧 rAF 指标，移除重复 resize listener；
 * - 零重渲染原子写 DOM：在 backdrop 高度更新的同一帧内直接写 `drawerShellRef.style.height`，
 *   保证 `backdrop.height - drawer.height` 守恒，彻底消除「先塌底再顶起 / 先顶飞再掉回」；
 * - 表情柜随输入抽屉保活不卸载，切回表情瞬间零重建白闪。
 */
export function useComposerKeyboardEmojiBridge(
  initialEmojiOpen: boolean,
): ComposerKeyboardEmojiBridge {
  const [emojiOpen, setEmojiOpen] = useState(initialEmojiOpen);
  const [handoffToKeyboard, setHandoffToKeyboard] = useState(false);
  const [drawerActivated, setDrawerActivated] = useState(initialEmojiOpen);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [targetDrawerHeightPx, setTargetDrawerHeightPx] = useState<number>(() =>
    readRememberedKeyboardHeight(),
  );

  const drawerShellRef = useRef<HTMLDivElement | null>(null);
  const emojiOpenRef = useRef(emojiOpen);
  emojiOpenRef.current = emojiOpen;
  const handoffRef = useRef(handoffToKeyboard);
  handoffRef.current = handoffToKeyboard;
  const isKeyboardOpenRef = useRef(isKeyboardOpen);
  isKeyboardOpenRef.current = isKeyboardOpen;
  const targetHeightRef = useRef(targetDrawerHeightPx);
  targetHeightRef.current = targetDrawerHeightPx;
  const liveDropRef = useRef(0);
  const lastAppliedHeightRef = useRef(initialEmojiOpen ? targetDrawerHeightPx : 0);
  const handoffTimerRef = useRef<number | null>(null);
  const emojiBlurFallbackTimerRef = useRef<number | null>(null);

  const viewportEnv = useMemo(() => detectViewportEnvironment(), []);
  const filePickerOpened = useIOSFilePickerOpened();
  const accessoryInsetRecovered = useIOSAccessoryInsetRecovered();
  const safariViewportExcludesAccessory = useSafariViewportExcludesAccessory();
  const weChatViewportExcludesAccessory = useWeChatViewportExcludesAccessory();

  const composerPlacement = useMemo(
    () =>
      computeComposerViewportPlacement({
        isKeyboardOpen,
        isIOS: viewportEnv.isIOS,
        isWeChat: viewportEnv.isWeChat,
        isStandalone: viewportEnv.isStandalone,
        isIOSLiquidGlass: viewportEnv.isIOSLiquidGlass,
        isIPad: viewportEnv.isIPad,
        isMobileSafari: viewportEnv.isMobileSafari,
        filePickerOpened,
        accessoryInsetRecovered,
        safariViewportExcludesAccessory,
        weChatViewportExcludesAccessory,
        restingMinPx: 10,
        keyboardMinPx: 8,
      }),
    [
      isKeyboardOpen,
      viewportEnv,
      filePickerOpened,
      accessoryInsetRecovered,
      safariViewportExcludesAccessory,
      weChatViewportExcludesAccessory,
    ],
  );

  const clearTimers = useCallback(() => {
    if (handoffTimerRef.current !== null) {
      window.clearTimeout(handoffTimerRef.current);
      handoffTimerRef.current = null;
    }
    if (emojiBlurFallbackTimerRef.current !== null) {
      window.clearTimeout(emojiBlurFallbackTimerRef.current);
      emojiBlurFallbackTimerRef.current = null;
    }
  }, []);

  const applyDrawerShellHeight = useCallback((heightPx: number, animate: boolean) => {
    const el = drawerShellRef.current;
    const clamped = Math.max(0, Math.round(heightPx));
    lastAppliedHeightRef.current = clamped;
    if (!el) return;
    el.style.transition = animate ? DRAWER_TRANSITION_CSS : 'none';
    el.style.height = `${clamped}px`;
  }, []);

  // 初始化首帧同步应用抽屉高度（如从底栏直接点笑脸打开）
  useLayoutEffect(() => {
    applyDrawerShellHeight(initialEmojiOpen ? targetHeightRef.current : 0, false);
  }, [applyDrawerShellHeight, initialEmojiOpen]);

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, [clearTimers]);

  const onViewportMetrics = useCallback(
    (metrics: ViewportLockMetrics) => {
      const prevDrop = liveDropRef.current;
      const drop = metrics.keyboardDropPx;
      liveDropRef.current = drop;

      // 实时校准当前设备真实键盘高度
      if (
        metrics.isKeyboardOpen &&
        isEditableActiveElement() &&
        drop >= MIN_EMOJI_DRAWER_HEIGHT_PX - 40 &&
        drop <= MAX_EMOJI_DRAWER_HEIGHT_PX + 80
      ) {
        const saved = saveRememberedKeyboardHeight(drop);
        if (saved !== targetHeightRef.current) {
          targetHeightRef.current = saved;
          setTargetDrawerHeightPx(saved);
        }
      }

      const wantsDrawer = emojiOpenRef.current || handoffRef.current;
      if (!wantsDrawer) {
        if (lastAppliedHeightRef.current !== 0) {
          applyDrawerShellHeight(0, false);
        }
        return;
      }

      // 同一 rAF 帧内原子计算剩余底槽高度：键盘占多少，抽屉精准让出多少（零过渡、零跳动）
      const targetH = targetHeightRef.current;
      const effectiveDrop = metrics.isKeyboardOpen ? drop : 0;
      const nextDrawerH = Math.max(0, targetH - effectiveDrop);

      if (handoffRef.current && metrics.isKeyboardOpen && effectiveDrop >= KEYBOARD_HEIGHT_THRESHOLD_PX) {
        // 键盘已升起接管：原子归零并静默退出 handoff
        if (handoffTimerRef.current !== null) {
          window.clearTimeout(handoffTimerRef.current);
          handoffTimerRef.current = null;
        }
        applyDrawerShellHeight(0, false);
        handoffRef.current = false;
        emojiOpenRef.current = false;
        setHandoffToKeyboard(false);
        setEmojiOpen(false);
        return;
      }

      // 键盘正在变化中或刚收起：禁用 CSS 高度过渡，同帧原子对齐，杜绝慢半拍闪跳
      const keyboardChanged = prevDrop !== drop || metrics.isKeyboardOpen;
      if (nextDrawerH !== lastAppliedHeightRef.current) {
        applyDrawerShellHeight(nextDrawerH, !keyboardChanged);
      }
    },
    [applyDrawerShellHeight],
  );

  const onKeyboardChange = useCallback(
    (open: boolean) => {
      isKeyboardOpenRef.current = open;
      setIsKeyboardOpen(open);
      if (open) {
        if (handoffRef.current) {
          if (handoffTimerRef.current !== null) {
            window.clearTimeout(handoffTimerRef.current);
            handoffTimerRef.current = null;
          }
          applyDrawerShellHeight(0, false);
          handoffRef.current = false;
          emojiOpenRef.current = false;
          setHandoffToKeyboard(false);
          setEmojiOpen(false);
        }
      } else {
        liveDropRef.current = 0;
        if (emojiBlurFallbackTimerRef.current !== null) {
          window.clearTimeout(emojiBlurFallbackTimerRef.current);
          emojiBlurFallbackTimerRef.current = null;
        }
        if (emojiOpenRef.current) {
          // 键盘收起完成：同帧无延迟原地顶满表情抽屉
          applyDrawerShellHeight(targetHeightRef.current, false);
        }
      }
    },
    [applyDrawerShellHeight],
  );

  const openEmoji = useCallback(() => {
    clearTimers();
    handoffRef.current = false;
    setHandoffToKeyboard(false);
    emojiOpenRef.current = true;
    setEmojiOpen(true);
    setDrawerActivated(true);

    const kbdActive = isKeyboardOpenRef.current || liveDropRef.current >= KEYBOARD_HEIGHT_THRESHOLD_PX;
    if (kbdActive) {
      // 键盘当前正在屏幕上：如果已有实测 drop，对齐目标高度；等待同帧 rAF 随键盘下落原子补位
      if (liveDropRef.current >= MIN_EMOJI_DRAWER_HEIGHT_PX - 40) {
        const saved = saveRememberedKeyboardHeight(liveDropRef.current);
        targetHeightRef.current = saved;
        setTargetDrawerHeightPx(saved);
      }
      const immediateH = Math.max(0, targetHeightRef.current - liveDropRef.current);
      applyDrawerShellHeight(immediateH, false);
      // 兜底：若极少数 WebView blur 后未及时上报 resize，260ms 后平滑补满
      emojiBlurFallbackTimerRef.current = window.setTimeout(() => {
        emojiBlurFallbackTimerRef.current = null;
        if (emojiOpenRef.current && lastAppliedHeightRef.current < targetHeightRef.current) {
          applyDrawerShellHeight(targetHeightRef.current, true);
        }
      }, 260);
    } else {
      // 静息态打开表情：启用苹果弹性曲线丝滑展开
      applyDrawerShellHeight(targetHeightRef.current, true);
    }
  }, [applyDrawerShellHeight, clearTimers]);

  const switchToKeyboard = useCallback(() => {
    if (!emojiOpenRef.current && !handoffRef.current) return;
    clearTimers();

    // 桌面端或键盘已在位：直接关闭表情柜（无软键盘走苹果曲线平滑收起）
    if (!isLikelySoftKeyboardDevice() || isKeyboardOpenRef.current) {
      handoffRef.current = false;
      emojiOpenRef.current = false;
      setHandoffToKeyboard(false);
      setEmojiOpen(false);
      applyDrawerShellHeight(0, !isKeyboardOpenRef.current);
      return;
    }

    // 移动端软键盘拉起期：保持当前高度占位直到键盘实际顶上来同帧原子让位
    handoffRef.current = true;
    setHandoffToKeyboard(true);
    handoffTimerRef.current = window.setTimeout(() => {
      handoffTimerRef.current = null;
      if (!handoffRef.current) return;
      handoffRef.current = false;
      emojiOpenRef.current = false;
      setHandoffToKeyboard(false);
      setEmojiOpen(false);
      applyDrawerShellHeight(0, true);
    }, KEYBOARD_HANDOFF_FALLBACK_MS);
  }, [applyDrawerShellHeight, clearTimers]);

  const drawerVisible = emojiOpen || handoffToKeyboard;

  return {
    emojiActive: emojiOpen && !handoffToKeyboard,
    drawerVisible,
    drawerActivated,
    drawerShellRef,
    targetDrawerHeightPx,
    composerPaddingBottom: drawerVisible ? '8px' : composerPlacement.paddingBottom,
    onKeyboardChange,
    onViewportMetrics,
    openEmoji,
    switchToKeyboard,
  };
}
