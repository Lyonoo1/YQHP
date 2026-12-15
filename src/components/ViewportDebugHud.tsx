import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeModalViewportLayout,
  detectViewportEnvironment,
  hasIOSFilePickerOpenedInSession,
  IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX,
  isIOSAccessoryInsetRecovered,
  isSafariViewportExcludingAccessory,
  isWeChatViewportExcludingAccessory,
  needsIOSAccessoryClearance,
  shouldUseHistorySentinel,
  subscribeIOSFilePickerOpened,
  subscribeSafariViewportExcludesAccessory,
  subscribeWeChatViewportExcludesAccessory,
  type ViewportEnvironment,
} from '../lib/visualViewport';

interface HudSnapshot {
  innerH: number;
  vvH: number;
  offT: number;
  hudTop: number;
  drop: number;
  hist: number;
  kbd: boolean;
  clr: number;
}

function readHudSnapshot(
  env: ViewportEnvironment,
  baselineWidthRef: React.MutableRefObject<number>,
  baselineHeightRef: React.MutableRefObject<number>,
): HudSnapshot {
  if (typeof window === 'undefined') {
    return { innerH: 0, vvH: 0, offT: 0, hudTop: 0, drop: 0, hist: 0, kbd: false, clr: 0 };
  }
  const curW = window.innerWidth;
  const curH = window.innerHeight;
  if (Math.abs(curW - baselineWidthRef.current) > 40) {
    baselineWidthRef.current = curW;
    baselineHeightRef.current = curH;
  } else if (curH > baselineHeightRef.current) {
    baselineHeightRef.current = curH;
  }

  const vv = window.visualViewport;
  const visualHeight = vv?.height ?? curH;
  const visualOffsetTop = vv?.offsetTop ?? 0;
  const layout = computeModalViewportLayout({
    layoutHeight: curH,
    visualHeight,
    visualOffsetTop,
    baselineHeight: baselineHeightRef.current,
  });

  const needsClearance =
    layout.isKeyboardOpen &&
    needsIOSAccessoryClearance(
      env.isIOS,
      env.isWeChat,
      env.isStandalone,
      hasIOSFilePickerOpenedInSession(),
      isIOSAccessoryInsetRecovered(),
      isSafariViewportExcludingAccessory(),
      env.isIOSLiquidGlass,
      env.isIPad,
      env.isMobileSafari,
      isWeChatViewportExcludingAccessory(),
    );

  return {
    innerH: Math.round(curH),
    vvH: Math.round(visualHeight),
    offT: Math.round(visualOffsetTop),
    hudTop: layout.top,
    drop: Math.max(0, Math.round(baselineHeightRef.current - visualHeight)),
    hist: typeof window.history?.length === 'number' ? window.history.length : 0,
    kbd: layout.isKeyboardOpen,
    clr: needsClearance ? IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX : 0,
  };
}

function isSameSnapshot(a: HudSnapshot, b: HudSnapshot): boolean {
  return (
    a.innerH === b.innerH &&
    a.vvH === b.vvH &&
    a.offT === b.offT &&
    a.hudTop === b.hudTop &&
    a.drop === b.drop &&
    a.hist === b.hist &&
    a.kbd === b.kbd &&
    a.clr === b.clr
  );
}

/**
 * Lightweight viewport diagnostic capsule dynamically loaded ONLY when `?debugViewport=1` is present.
 * Zero execution, zero DOM nodes, and zero event listeners for normal users.
 */
export const ViewportDebugHud: React.FC = () => {
  const env = useMemo(() => detectViewportEnvironment(), []);
  const sentinelEnabled = useMemo(() => shouldUseHistorySentinel(env), [env]);
  const baselineWidthRef = useRef<number>(typeof window !== 'undefined' ? window.innerWidth : 0);
  const baselineHeightRef = useRef<number>(typeof window !== 'undefined' ? window.innerHeight : 0);
  const [snap, setSnap] = useState<HudSnapshot>(() =>
    readHudSnapshot(env, baselineWidthRef, baselineHeightRef),
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rafId = 0;

    const refresh = () => {
      rafId = 0;
      const next = readHudSnapshot(env, baselineWidthRef, baselineHeightRef);
      setSnap((prev) => (isSameSnapshot(prev, next) ? prev : next));
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(refresh);
    };

    const vv = window.visualViewport;
    vv?.addEventListener('resize', schedule);
    vv?.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    window.addEventListener('focusin', schedule);
    window.addEventListener('focusout', schedule);
    window.addEventListener('popstate', schedule);
    const unsubPicker = subscribeIOSFilePickerOpened(schedule);
    const unsubSafari = subscribeSafariViewportExcludesAccessory(schedule);
    const unsubWeChat = subscribeWeChatViewportExcludesAccessory(schedule);
    const pollTimer = window.setInterval(schedule, 500);

    refresh();

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.clearInterval(pollTimer);
      vv?.removeEventListener('resize', schedule);
      vv?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('focusin', schedule);
      window.removeEventListener('focusout', schedule);
      window.removeEventListener('popstate', schedule);
      unsubPicker();
      unsubSafari();
      unsubWeChat();
    };
  }, [env]);

  return (
    <div
      aria-hidden="true"
      data-testid="viewport-debug-hud"
      className="fixed left-1/2 -translate-x-1/2 z-[9999] pointer-events-none select-none max-w-[calc(100vw-16px)] overflow-hidden rounded-xl bg-black/75 border border-white/15 px-2.5 py-1 text-[10px] leading-[1.35] font-mono tabular-nums text-white/95 shadow-lg whitespace-nowrap"
      style={{
        top:
          snap.hudTop > 0
            ? `calc(env(safe-area-inset-top, 0px) + ${snap.hudTop + 4}px)`
            : 'calc(env(safe-area-inset-top, 0px) + 4px)',
      }}
    >
      <div className="truncate">
        {env.container} | wk26:{env.isIOSLiquidGlass ? 1 : 0} | hist:{snap.hist} | sent:
        {sentinelEnabled ? 1 : 0}
      </div>
      <div className="truncate">
        in:{snap.innerH} vv:{snap.vvH} off:{snap.offT} drop:{snap.drop} | kbd:{snap.kbd ? 1 : 0}{' '}
        clr:{snap.clr}px
      </div>
    </div>
  );
};
