import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ChevronLeft } from 'lucide-react';
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useTransform,
} from 'motion/react';
import { useOverlayBackGuard } from '../../lib/useOverlayBackGuard';
import { usePageView } from '../../lib/track';

export interface NavRoute {
  key: string;
  title: string;
  largeTitle?: boolean;
  backLabel?: string;
  trailing?: React.ReactNode;
  trackPage?: string;
  render: () => React.ReactNode;
}

export interface NavigationContextValue {
  push: (route: NavRoute) => void;
  pop: () => void;
  popToRoot: () => void;
  replaceTop: (route: NavRoute) => void;
  updateRoute: (
    key: string,
    patch: Partial<Pick<NavRoute, 'title' | 'trailing' | 'backLabel'>>,
  ) => void;
  depth: number;
  canPop: boolean;
}

export interface NavigationStackProps {
  root: NavRoute;
  mode?: 'inline-root' | 'fullscreen';
  onDismissRoot?: () => void;
  dismissRootLabel?: string;
  className?: string;
}

const NavigationContext = createContext<NavigationContextValue | null>(null);

export function useNavigation(): NavigationContextValue {
  const ctx = useContext(NavigationContext);
  if (!ctx) {
    throw new Error('useNavigation must be used within a NavigationStack');
  }
  return ctx;
}

const EASE_IOS = [0.32, 0.72, 0, 1] as const;
const EDGE_SWIPE_ZONE_PX = 36;
const BACK_SWIPE_POP_RATIO = 0.28;
const BACK_SWIPE_POP_VELOCITY = 0.45; // px/ms

const OverlayBackGuardEntry: React.FC<{
  onBack: () => void;
  canClose: () => boolean;
}> = ({ onBack, canClose }) => {
  useOverlayBackGuard(true, onBack, canClose);
  return null;
};

interface NavigationPaneProps {
  route: NavRoute;
  backText: string | null;
  onBack?: () => void;
  isInOverlay: boolean;
  isTop: boolean;
}

const NavigationPane: React.FC<NavigationPaneProps> = ({
  route,
  backText,
  onBack,
  isInOverlay,
  isTop,
}) => {
  const [scrolled, setScrolled] = useState(false);
  const [pastLargeTitle, setPastLargeTitle] = useState(false);

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const top = e.currentTarget.scrollTop;
      setScrolled(top > 4);
      if (route.largeTitle) {
        setPastLargeTitle(top > 28);
      }
    },
    [route.largeTitle],
  );

  const showSmallTitle = !route.largeTitle || pastLargeTitle;

  if (!isInOverlay) {
    // Inline root mode (renders seamlessly in parent flow or constrained height)
    return (
      <div className="ios-surface flex flex-col flex-1 min-h-0">
        {route.largeTitle ? (
          <div className="shrink-0 px-4 pt-3 pb-2 flex items-center justify-between gap-2">
            <h1 className="text-[32px] font-bold tracking-[-0.02em] leading-[1.15] text-[var(--ios-label)] truncate">
              {route.title}
            </h1>
            {route.trailing && (
              <div className="shrink-0 flex items-center">{route.trailing}</div>
            )}
          </div>
        ) : (
          <header className="sticky top-0 z-20 shrink-0 relative bg-[rgba(249,249,249,0.88)] backdrop-blur-xl">
            <div className="h-[44px] px-2 flex items-center justify-between relative">
              <div className="min-w-[60px] flex items-center justify-start" />
              <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 max-w-[calc(100%-150px)] truncate text-[17px] font-semibold tracking-[-0.015em] text-[var(--ios-label)]">
                {route.title}
              </div>
              <div className="min-w-[60px] flex items-center justify-end pr-2 shrink-0">
                {route.trailing}
              </div>
            </div>
            <div
              aria-hidden="true"
              className="absolute bottom-0 inset-x-0 h-px bg-[var(--ios-sep)] scale-y-50 origin-bottom pointer-events-none"
            />
          </header>
        )}

        <div
          onScroll={handleScroll}
          className="flex-1 min-h-0 overflow-y-auto app-scroll overscroll-y-contain"
        >
          {route.render()}
        </div>
      </div>
    );
  }

  return (
    <div
      aria-hidden={!isTop}
      className={`ios-surface w-full h-full flex flex-col ${
        isTop ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
    >
      <header
        className={`sticky top-0 z-20 shrink-0 relative pt-safe transition-colors duration-150 ${
          route.largeTitle && !scrolled
            ? 'bg-[var(--ios-bg)]'
            : 'bg-[rgba(249,249,249,0.88)] backdrop-blur-xl'
        }`}
      >
        <div className="h-[44px] px-2 flex items-center justify-between relative">
          <div className="relative z-10 flex items-center min-w-0 max-w-[38%]">
            {backText && onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label={`返回${backText}`}
                className="min-h-[44px] pl-1 pr-2 -ml-0.5 flex items-center gap-0.5 text-[var(--ios-blue)] active:opacity-50 transition-opacity cursor-pointer min-w-0"
              >
                <ChevronLeft
                  className="w-[24px] h-[24px] shrink-0 -mr-0.5"
                  strokeWidth={2.25}
                  aria-hidden="true"
                />
                <span className="text-[17px] leading-none truncate">
                  {backText}
                </span>
              </button>
            )}
          </div>

          <div
            aria-hidden={!showSmallTitle}
            className={`pointer-events-none absolute left-1/2 -translate-x-1/2 max-w-[calc(100%-164px)] truncate text-[17px] font-semibold tracking-[-0.015em] text-[var(--ios-label)] transition-opacity duration-150 ${
              showSmallTitle ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {route.title}
          </div>

          <div className="relative z-10 flex items-center justify-end pr-2 shrink-0">
            {route.trailing}
          </div>
        </div>

        <div
          aria-hidden="true"
          className={`absolute bottom-0 inset-x-0 h-px bg-[var(--ios-sep)] scale-y-50 origin-bottom pointer-events-none transition-opacity duration-150 ${
            scrolled ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </header>

      <div
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto app-scroll overscroll-y-contain"
      >
        {route.largeTitle && (
          <h1 className="text-[32px] font-bold tracking-[-0.02em] leading-[1.15] text-[var(--ios-label)] px-4 pt-1 pb-2">
            {route.title}
          </h1>
        )}
        {route.render()}
      </div>
    </div>
  );
};

export const NavigationStack: React.FC<NavigationStackProps> = ({
  root,
  mode = 'inline-root',
  onDismissRoot,
  dismissRootLabel = '返回',
  className,
}) => {
  const [pushedRoutes, setPushedRoutes] = useState<NavRoute[]>([]);
  const [rootPatch, setRootPatch] = useState<{
    key: string;
    patch: Partial<Pick<NavRoute, 'title' | 'trailing' | 'backLabel'>>;
  } | null>(null);
  const [overlayExiting, setOverlayExiting] = useState(false);
  const [instantExitFlag, setInstantExitFlag] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragX = useMotionValue(0);
  const topSwipeProgress = useMotionValue(0);
  const underlyingOffset = useTransform(
    topSwipeProgress,
    (p) => `${28 * p}%`,
  );
  const scrimFade = useTransform(
    topSwipeProgress,
    (p) => Math.max(0, 1 - p),
  );

  const pushedRoutesRef = useRef(pushedRoutes);
  pushedRoutesRef.current = pushedRoutes;
  const rootKeyRef = useRef(root.key);
  rootKeyRef.current = root.key;
  const onDismissRootRef = useRef(onDismissRoot);
  onDismissRootRef.current = onDismissRoot;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const completingSwipeRef = useRef(false);
  const edgeDragRef = useRef<{
    active: boolean;
    engaged: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    width: number;
    samples: Array<{ x: number; t: number }>;
  } | null>(null);

  const effectiveRoot: NavRoute = useMemo(() => {
    if (!rootPatch || rootPatch.key !== root.key) return root;
    return {
      ...root,
      ...rootPatch.patch,
    };
  }, [root, rootPatch]);

  const topTrackPage =
    pushedRoutes.length > 0
      ? pushedRoutes[pushedRoutes.length - 1]?.trackPage
      : effectiveRoot.trackPage;

  usePageView(topTrackPage ?? '', {
    pageType: topTrackPage?.startsWith('admin_') ? 'admin' : 'sheet',
    active: Boolean(topTrackPage && !topTrackPage.startsWith('admin_')),
  });

  const canGoBack =
    pushedRoutes.length > 0 || (mode === 'fullscreen' && Boolean(onDismissRoot));
  const canGoBackRef = useRef(canGoBack);
  canGoBackRef.current = canGoBack;

  const push = useCallback((route: NavRoute) => {
    setInstantExitFlag(false);
    completingSwipeRef.current = false;
    dragX.set(0);
    topSwipeProgress.set(0);
    setOverlayExiting(false);
    setPushedRoutes((prev) => {
      if (prev.length > 0 && prev[prev.length - 1].key === route.key) {
        return prev;
      }
      return [...prev, route];
    });
  }, [dragX, topSwipeProgress]);

  const pop = useCallback(() => {
    setInstantExitFlag(false);
    completingSwipeRef.current = false;
    dragX.set(0);
    topSwipeProgress.set(0);
    if (pushedRoutesRef.current.length > 0) {
      if (
        modeRef.current === 'inline-root' &&
        pushedRoutesRef.current.length === 1
      ) {
        setOverlayExiting(true);
      }
      setPushedRoutes((prev) => (prev.length > 0 ? prev.slice(0, -1) : prev));
      return;
    }
    if (modeRef.current === 'fullscreen') {
      onDismissRootRef.current?.();
    }
  }, [dragX, topSwipeProgress]);

  const popToRoot = useCallback(() => {
    setInstantExitFlag(false);
    completingSwipeRef.current = false;
    dragX.set(0);
    topSwipeProgress.set(0);
    if (pushedRoutesRef.current.length > 0) {
      if (modeRef.current === 'inline-root') {
        setOverlayExiting(true);
      }
      setPushedRoutes([]);
    }
  }, [dragX, topSwipeProgress]);

  const replaceTop = useCallback(
    (route: NavRoute) => {
      setInstantExitFlag(false);
      completingSwipeRef.current = false;
      dragX.set(0);
      topSwipeProgress.set(0);
      setPushedRoutes((prev) => {
        if (prev.length === 0) return [route];
        return [...prev.slice(0, -1), route];
      });
    },
    [dragX, topSwipeProgress],
  );

  const updateRoute = useCallback(
    (
      key: string,
      patch: Partial<Pick<NavRoute, 'title' | 'trailing' | 'backLabel'>>,
    ) => {
      if (key === rootKeyRef.current) {
        setRootPatch((prev) => {
          const currentPatch =
            prev && prev.key === key ? prev.patch : undefined;
          const nextTitle =
            'title' in patch ? patch.title : currentPatch?.title;
          const nextTrailing =
            'trailing' in patch ? patch.trailing : currentPatch?.trailing;
          const nextBackLabel =
            'backLabel' in patch ? patch.backLabel : currentPatch?.backLabel;

          if (
            currentPatch &&
            Object.is(nextTitle, currentPatch.title) &&
            Object.is(nextTrailing, currentPatch.trailing) &&
            Object.is(nextBackLabel, currentPatch.backLabel)
          ) {
            return prev;
          }

          return {
            key,
            patch: {
              ...(nextTitle !== undefined ? { title: nextTitle } : {}),
              ...('trailing' in patch ||
              (currentPatch && 'trailing' in currentPatch)
                ? { trailing: nextTrailing }
                : {}),
              ...('backLabel' in patch ||
              (currentPatch && 'backLabel' in currentPatch)
                ? { backLabel: nextBackLabel }
                : {}),
            },
          };
        });
        return;
      }

      setPushedRoutes((prev) => {
        const idx = prev.findIndex((r) => r.key === key);
        if (idx === -1) return prev;
        const current = prev[idx];
        const nextTitle =
          'title' in patch && patch.title !== undefined
            ? patch.title
            : current.title;
        const nextTrailing =
          'trailing' in patch ? patch.trailing : current.trailing;
        const nextBackLabel =
          'backLabel' in patch ? patch.backLabel : current.backLabel;

        if (
          Object.is(nextTitle, current.title) &&
          Object.is(nextTrailing, current.trailing) &&
          Object.is(nextBackLabel, current.backLabel)
        ) {
          return prev;
        }

        const next = prev.slice();
        next[idx] = {
          ...current,
          title: nextTitle,
          trailing: nextTrailing,
          backLabel: nextBackLabel,
        };
        return next;
      });
    },
    [],
  );

  const handleBack = useCallback(() => {
    pop();
  }, [pop]);

  const canCloseGuard = useCallback(() => !completingSwipeRef.current, []);

  // Reset swipe motion values synchronously before browser paint after an instant swipe-pop
  useLayoutEffect(() => {
    if (instantExitFlag) {
      dragX.set(0);
      topSwipeProgress.set(0);
      completingSwipeRef.current = false;
      const timer = window.setTimeout(() => {
        setInstantExitFlag(false);
      }, 32);
      return () => window.clearTimeout(timer);
    }
  }, [instantExitFlag, dragX, topSwipeProgress]);

  // Global pointer listeners for left-edge right-swipe back
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const state = edgeDragRef.current;
      if (!state || !state.active || e.pointerId !== state.pointerId) return;

      const dx = e.clientX - state.startX;
      const dy = e.clientY - state.startY;

      if (!state.engaged) {
        if (dx < -4 || (Math.abs(dy) > 12 && Math.abs(dy) > Math.max(0, dx))) {
          edgeDragRef.current = null;
          return;
        }
        if (dx > 8 && dx > Math.abs(dy) * 1.2) {
          state.engaged = true;
        } else {
          return;
        }
      }

      if (e.cancelable) {
        e.preventDefault();
      }

      const clampedDx = Math.max(0, Math.min(dx, state.width));
      dragX.set(clampedDx);
      topSwipeProgress.set(state.width > 0 ? clampedDx / state.width : 0);

      const now = performance.now();
      state.samples.push({ x: e.clientX, t: now });
      while (state.samples.length > 2 && now - state.samples[0].t > 100) {
        state.samples.shift();
      }
    };

    const finishDrag = (e: PointerEvent) => {
      const state = edgeDragRef.current;
      if (!state || e.pointerId !== state.pointerId) return;
      edgeDragRef.current = null;

      if (!state.engaged) return;

      // Prevent a click on underlying rows/buttons upon swipe release
      const suppressClick = (ev: MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      window.addEventListener('click', suppressClick, {
        capture: true,
        once: true,
      });
      window.setTimeout(() => {
        window.removeEventListener('click', suppressClick, { capture: true });
      }, 60);

      let velocityX = 0;
      if (state.samples.length >= 2) {
        const first = state.samples[0];
        const last = state.samples[state.samples.length - 1];
        const dt = last.t - first.t;
        if (dt > 0) {
          velocityX = (last.x - first.x) / dt;
        }
      }

      const clampedDx = Math.max(
        0,
        Math.min(e.clientX - state.startX, state.width),
      );
      const shouldPop =
        e.type !== 'pointercancel' &&
        (clampedDx > state.width * BACK_SWIPE_POP_RATIO ||
          velocityX > BACK_SWIPE_POP_VELOCITY);

      if (shouldPop) {
        completingSwipeRef.current = true;
        const progress = state.width > 0 ? clampedDx / state.width : 0;
        const remainingDuration = Math.max(
          0.1,
          Math.min(0.24, (1 - progress) * 0.28),
        );

        Promise.all([
          animate(dragX, state.width, {
            duration: remainingDuration,
            ease: EASE_IOS,
          }).finished,
          animate(topSwipeProgress, 1, {
            duration: remainingDuration,
            ease: EASE_IOS,
          }).finished,
        ]).then(() => {
          if (pushedRoutesRef.current.length > 0) {
            setInstantExitFlag(true);
            setPushedRoutes((prev) =>
              prev.length > 0 ? prev.slice(0, -1) : prev,
            );
          } else if (
            modeRef.current === 'fullscreen' &&
            onDismissRootRef.current
          ) {
            completingSwipeRef.current = false;
            onDismissRootRef.current();
          } else {
            completingSwipeRef.current = false;
            dragX.set(0);
            topSwipeProgress.set(0);
          }
        });
      } else {
        animate(dragX, 0, { type: 'spring', stiffness: 460, damping: 38 });
        animate(topSwipeProgress, 0, {
          type: 'spring',
          stiffness: 460,
          damping: 38,
        });
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
    };
  }, [dragX, topSwipeProgress]);

  // Coordinate touch events on viewport so edge-swipe blocks native Safari back
  // and does not double-fire useOverlayBackGuard's window edge-touch handler.
  const overlayActive =
    mode === 'fullscreen' || pushedRoutes.length > 0 || overlayExiting;

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !overlayActive) return;

    const onTouchStart = (e: TouchEvent) => {
      if (!canGoBackRef.current || e.touches.length !== 1) return;
      if (document.querySelector('[role="dialog"]')) return;

      const t = e.touches[0];
      const rect = el.getBoundingClientRect();
      const relX = t.clientX - rect.left;
      if (relX < 0 || relX > EDGE_SWIPE_ZONE_PX) return;

      e.stopPropagation();
      const target = e.target as HTMLElement | null;
      if (
        t.clientX <= 24 &&
        !target?.closest('button, a, input, select, textarea, [role="button"]') &&
        e.cancelable
      ) {
        e.preventDefault();
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (edgeDragRef.current?.engaged && e.cancelable) {
        e.preventDefault();
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
    };
  }, [overlayActive]);

  const handleViewportPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!canGoBackRef.current || completingSwipeRef.current) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (document.querySelector('[role="dialog"]')) return;

      const el = viewportRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const relX = e.clientX - rect.left;
      if (relX < 0 || relX > EDGE_SWIPE_ZONE_PX) return;

      edgeDragRef.current = {
        active: true,
        engaged: false,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        width: rect.width || 400,
        samples: [{ x: e.clientX, t: performance.now() }],
      };
    },
    [],
  );

  const contextValue = useMemo<NavigationContextValue>(
    () => ({
      push,
      pop,
      popToRoot,
      replaceTop,
      updateRoute,
      depth: pushedRoutes.length,
      canPop: pushedRoutes.length > 0,
    }),
    [push, pop, popToRoot, replaceTop, updateRoute, pushedRoutes.length],
  );

  const overlayRoutes: NavRoute[] = useMemo(() => {
    if (mode === 'fullscreen') {
      return [effectiveRoot, ...pushedRoutes];
    }
    return pushedRoutes;
  }, [mode, effectiveRoot, pushedRoutes]);

  const renderOverlayViewport = () => (
    <div
      ref={viewportRef}
      onPointerDown={handleViewportPointerDown}
      className={`w-full max-w-[480px] h-full overflow-hidden relative shadow-2xl ${
        mode === 'fullscreen' || pushedRoutes.length > 1
          ? 'bg-[var(--ios-bg)]'
          : 'bg-transparent'
      }`}
    >
      {mode === 'inline-root' && pushedRoutes.length <= 1 && (
        <motion.div
          aria-hidden="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: pushedRoutes.length > 0 ? 1 : 0 }}
          transition={{ duration: instantExitFlag ? 0 : 0.25 }}
          className="absolute inset-0 pointer-events-none"
        >
          <motion.div
            style={{ opacity: scrimFade }}
            className="w-full h-full bg-black/15"
          />
        </motion.div>
      )}

      <AnimatePresence
        custom={instantExitFlag}
        onExitComplete={() => {
          if (pushedRoutesRef.current.length === 0) {
            setOverlayExiting(false);
          }
          if (instantExitFlag) {
            setInstantExitFlag(false);
          }
        }}
      >
        {overlayRoutes.map((route, idx) => {
          const isRootPane = mode === 'fullscreen' && idx === 0;
          const isTop = idx === overlayRoutes.length - 1;
          const isCovered = idx < overlayRoutes.length - 1;
          const isUnderTop = idx === overlayRoutes.length - 2;

          let backText: string | null = null;
          if (isRootPane) {
            backText = onDismissRoot ? dismissRootLabel : null;
          } else if (idx > 0) {
            backText =
              route.backLabel ?? overlayRoutes[idx - 1]?.title ?? '返回';
          } else {
            // inline-root index 0 of pushedRoutes -> parent is effectiveRoot
            backText = route.backLabel ?? effectiveRoot.title;
          }

          return (
            <motion.div
              key={route.key}
              initial={isRootPane ? { x: '0%' } : { x: '100%' }}
              animate={{
                x: isCovered ? '-28%' : '0%',
                transition: instantExitFlag
                  ? { duration: 0 }
                  : { duration: 0.3, ease: EASE_IOS },
              }}
              exit="exit"
              variants={{
                exit: (isInstant: boolean) =>
                  isInstant
                    ? {
                        x: '100%',
                        opacity: 0,
                        transition: { duration: 0 },
                      }
                    : {
                        x: '100%',
                        transition: { duration: 0.28, ease: EASE_IOS },
                      },
              }}
              style={{ zIndex: 10 + idx }}
              className="absolute inset-0 will-change-transform"
            >
              <motion.div
                style={{
                  x: isTop
                    ? dragX
                    : isUnderTop
                      ? underlyingOffset
                      : undefined,
                }}
                className="w-full h-full flex flex-col bg-[var(--ios-bg)] shadow-[-12px_0_28px_rgba(0,0,0,0.12)]"
              >
                <NavigationPane
                  route={route}
                  backText={backText}
                  onBack={handleBack}
                  isInOverlay={true}
                  isTop={isTop}
                />
              </motion.div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );

  return (
    <NavigationContext.Provider value={contextValue}>
      {mode === 'fullscreen' && onDismissRoot && (
        <OverlayBackGuardEntry
          onBack={onDismissRoot}
          canClose={canCloseGuard}
        />
      )}
      {pushedRoutes.map((route) => (
        <OverlayBackGuardEntry
          key={`guard-${route.key}`}
          onBack={pop}
          canClose={canCloseGuard}
        />
      ))}

      {mode === 'fullscreen' ? (
        <div
          role="region"
          aria-label="管理导航"
          className={`fixed inset-0 z-40 flex justify-center bg-black/25 ${
            className ?? ''
          }`}
        >
          {renderOverlayViewport()}
        </div>
      ) : (
        <div
          role="region"
          aria-label="管理导航"
          className={`ios-surface flex flex-col ${className ?? ''}`}
        >
          <NavigationPane
            route={effectiveRoot}
            backText={null}
            isInOverlay={false}
            isTop={pushedRoutes.length === 0}
          />

          {overlayActive && (
            <div
              className={`fixed inset-0 z-40 flex justify-center ${
                pushedRoutes.length === 0
                  ? 'pointer-events-none bg-transparent'
                  : 'bg-black/20'
              }`}
            >
              {renderOverlayViewport()}
            </div>
          )}
        </div>
      )}
    </NavigationContext.Provider>
  );
};
