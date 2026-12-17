import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
} from './useVisualViewportLock';
import { isEditableActiveElement } from './useWeChatKeyboardScrollReset';

const KEYBOARD_HEIGHT_STORAGE_KEY = 'yqhp:composer-kb-height:v1';
export const DEFAULT_EMOJI_DRAWER_HEIGHT_PX = 260;
const MIN_EMOJI_DRAWER_HEIGHT_PX = 232;
const MAX_EMOJI_DRAWER_HEIGHT_PX = 360;
const KEYBOARD_HANDOFF_FALLBACK_MS = 320;

let cachedKeyboardHeightPx: number | null = null;

function clampDrawerHeight(height: number): number {
  if (!Number.isFinite(height) || height <= 0) return DEFAULT_EMOJI_DRAWER_HEIGHT_PX;
  return Math.min(MAX_EMOJI_DRAWER_HEIGHT_PX, Math.max(MIN_EMOJI_DRAWER_HEIGHT_PX, Math.round(height)));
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
  /** 抽屉 DOM 是否应保持渲染（包含键盘接管过渡期） */
  drawerMounted: boolean;
  /** 当前外层占位高度（实时扣除系统键盘已占高度，避免叠高或先塌底再顶起） */
  renderedDrawerHeightPx: number;
  /** 抽屉内容区固定高度（防止高度动画时内部网格挤压跳动） */
  targetDrawerHeightPx: number;
  /** 是否启用 CSS 高度过渡动画（键盘等高互换帧禁用动画以免慢半拍，静息开关启用丝滑动画） */
  animateDrawerHeight: boolean;
  /** 抽屉是否正在底部占位（占位时输入区底部仅留紧凑 8px，避免叠加 safe-area） */
  isDrawerHoldingSpace: boolean;
  /** 输入区容器的底部内边距（复用 AI 助手同款 `computeComposerViewportPlacement`，避开 PWA/微信双重白底） */
  composerPaddingBottom: string;
  /** 同步响应 BottomSheetModal 的键盘状态变化 */
  onKeyboardChange: (open: boolean) => void;
  /** 切换到表情模式 */
  openEmoji: () => void;
  /** 从表情模式切回键盘模式（移动端保持等高接管直到键盘到位，桌面端直接平滑收起） */
  switchToKeyboard: () => void;
}

/**
 * 微信/原生风格「键盘 ↔ 表情柜」等高接管状态机：
 * - 实时记住当前设备会话的真实软键盘高度（默认 260px，首次弹键盘后自动校准）；
 * - 键盘 -> 表情：键盘退场期间抽屉按 `max(0, targetHeight - liveKeyboardDrop)` 补位，避免先叠加顶飞或塌底；
 * - 表情 -> 键盘：输入法拉起期间抽屉短暂保高占位，等键盘实际就位后再卸载，避免闪跳和点击穿透；
 * - 桌面端或外接蓝牙键盘（无软键盘弹出）走短兜底平滑收起，不会卡死展开态。
 */
export function useComposerKeyboardEmojiBridge(
  initialEmojiOpen: boolean,
): ComposerKeyboardEmojiBridge {
  const [emojiOpen, setEmojiOpen] = useState(initialEmojiOpen);
  const [handoffToKeyboard, setHandoffToKeyboard] = useState(false);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [targetDrawerHeightPx, setTargetDrawerHeightPx] = useState<number>(() =>
    readRememberedKeyboardHeight(),
  );
  const [liveKeyboardDropPx, setLiveKeyboardDropPx] = useState(0);
  const [suppressTransition, setSuppressTransition] = useState(false);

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

  const baselineHeightRef = useRef(
    typeof window !== 'undefined' ? window.innerHeight : 0,
  );
  const handoffTimerRef = useRef<number | null>(null);
  const suppressTimerRef = useRef<number | null>(null);

  const clearHandoffTimer = useCallback(() => {
    if (handoffTimerRef.current !== null) {
      window.clearTimeout(handoffTimerRef.current);
      handoffTimerRef.current = null;
    }
  }, []);

  const flashSuppressTransition = useCallback(() => {
    setSuppressTransition(true);
    if (suppressTimerRef.current !== null) {
      window.clearTimeout(suppressTimerRef.current);
    }
    suppressTimerRef.current = window.setTimeout(() => {
      suppressTimerRef.current = null;
      setSuppressTransition(false);
    }, 120);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;

    const syncDrop = () => {
      const innerH = window.innerHeight;
      if (innerH > baselineHeightRef.current) {
        baselineHeightRef.current = innerH;
      }
      const visualH = vv?.height ?? innerH;
      const drop = Math.max(0, Math.round(baselineHeightRef.current - visualH));
      const nextDrop = drop >= KEYBOARD_HEIGHT_THRESHOLD_PX ? drop : 0;
      setLiveKeyboardDropPx(nextDrop);
      if (
        isEditableActiveElement() &&
        nextDrop >= MIN_EMOJI_DRAWER_HEIGHT_PX - 40 &&
        nextDrop <= MAX_EMOJI_DRAWER_HEIGHT_PX + 80
      ) {
        const saved = saveRememberedKeyboardHeight(nextDrop);
        setTargetDrawerHeightPx(saved);
      }
    };

    syncDrop();
    vv?.addEventListener('resize', syncDrop);
    window.addEventListener('resize', syncDrop);
    return () => {
      vv?.removeEventListener('resize', syncDrop);
      window.removeEventListener('resize', syncDrop);
    };
  }, []);

  useEffect(() => {
    return () => {
      clearHandoffTimer();
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
      }
    };
  }, [clearHandoffTimer]);

  const onKeyboardChange = useCallback(
    (open: boolean) => {
      setIsKeyboardOpen(open);
      if (open) {
        const vv = typeof window !== 'undefined' ? window.visualViewport : null;
        const innerH = typeof window !== 'undefined' ? window.innerHeight : 0;
        if (innerH > baselineHeightRef.current) baselineHeightRef.current = innerH;
        const drop = Math.max(0, Math.round(baselineHeightRef.current - (vv?.height ?? innerH)));
        if (drop >= KEYBOARD_HEIGHT_THRESHOLD_PX) {
          setLiveKeyboardDropPx(drop);
          const saved = saveRememberedKeyboardHeight(drop);
          setTargetDrawerHeightPx(saved);
        }
        // 键盘已经顶上来了：立即静默卸掉保高中的表情抽屉（无动画跳变）
        setHandoffToKeyboard((wasHandingOff) => {
          if (wasHandingOff) {
            clearHandoffTimer();
            flashSuppressTransition();
            setEmojiOpen(false);
          }
          return false;
        });
      } else {
        setLiveKeyboardDropPx(0);
        // 键盘刚收起且目标就是表情柜：该帧无延迟原地顶替键盘高度
        setEmojiOpen((curOpen) => {
          if (curOpen) flashSuppressTransition();
          return curOpen;
        });
      }
    },
    [clearHandoffTimer, flashSuppressTransition],
  );

  const openEmoji = useCallback(() => {
    clearHandoffTimer();
    setHandoffToKeyboard(false);
    if (isKeyboardOpen || liveKeyboardDropPx > 0) {
      flashSuppressTransition();
    }
    setEmojiOpen(true);
  }, [clearHandoffTimer, flashSuppressTransition, isKeyboardOpen, liveKeyboardDropPx]);

  const switchToKeyboard = useCallback(() => {
    if (!emojiOpen && !handoffToKeyboard) return;
    clearHandoffTimer();

    // 桌面端或键盘已在位：直接关闭表情柜，走丝滑 CSS 收起
    if (!isLikelySoftKeyboardDevice() || isKeyboardOpen) {
      if (isKeyboardOpen) flashSuppressTransition();
      setHandoffToKeyboard(false);
      setEmojiOpen(false);
      return;
    }

    // 移动端软键盘拉起期：保持等高占位，避免先掉底再弹起；若超时未弹（如外接键盘）则平滑收起
    setHandoffToKeyboard(true);
    handoffTimerRef.current = window.setTimeout(() => {
      handoffTimerRef.current = null;
      setHandoffToKeyboard(false);
      setEmojiOpen(false);
    }, KEYBOARD_HANDOFF_FALLBACK_MS);
  }, [clearHandoffTimer, emojiOpen, flashSuppressTransition, handoffToKeyboard, isKeyboardOpen]);

  const drawerVisible = emojiOpen || handoffToKeyboard;
  const effectiveKeyboardDrop = isKeyboardOpen ? liveKeyboardDropPx : 0;
  const renderedDrawerHeightPx = drawerVisible
    ? Math.max(0, targetDrawerHeightPx - effectiveKeyboardDrop)
    : 0;
  const isDrawerHoldingSpace = renderedDrawerHeightPx > 0;

  return {
    emojiActive: emojiOpen && !handoffToKeyboard,
    drawerMounted: drawerVisible || isDrawerHoldingSpace,
    renderedDrawerHeightPx,
    targetDrawerHeightPx,
    animateDrawerHeight: !suppressTransition && effectiveKeyboardDrop === 0,
    isDrawerHoldingSpace,
    composerPaddingBottom: isDrawerHoldingSpace ? '8px' : composerPlacement.paddingBottom,
    onKeyboardChange,
    openEmoji,
    switchToKeyboard,
  };
}
