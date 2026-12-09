import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  INSTALL_BANNER_DISMISS_COOLDOWN_MS,
  detectInstallEnvironment,
  detectIsStandalone,
  hasWebAppManifest,
  isInstallBannerDismissed,
  isPwaInstallEligible,
  persistInstallBannerDismiss,
  shouldShowInstallBanner,
  type InstallEnvironment,
} from './pwaInstall';
import { track } from './track';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type DevInstallMockMode =
  | 'off'
  | 'ios-safari'
  | 'ios-wechat'
  | 'android-native'
  | 'android-browser'
  | 'android-wechat';

const DEV_MOCK_STORAGE_KEY = 'yqhp_dev_a2hs_mock_mode_v1';

const DEV_MOCK_ENV_MAP: Record<Exclude<DevInstallMockMode, 'off'>, InstallEnvironment> = {
  'ios-safari': {
    platform: 'ios',
    browser: 'safari',
    isMobile: true,
    isStandalone: false,
    isInApp: false,
  },
  'ios-wechat': {
    platform: 'ios',
    browser: 'wechat',
    isMobile: true,
    isStandalone: false,
    isInApp: true,
  },
  'android-native': {
    platform: 'android',
    browser: 'chrome',
    isMobile: true,
    isStandalone: false,
    isInApp: false,
  },
  'android-browser': {
    platform: 'android',
    browser: 'other',
    isMobile: true,
    isStandalone: false,
    isInApp: false,
  },
  'android-wechat': {
    platform: 'android',
    browser: 'wechat',
    isMobile: true,
    isStandalone: false,
    isInApp: true,
  },
};

function isValidDevMockMode(value: string | null): value is DevInstallMockMode {
  return (
    value === 'off' ||
    value === 'ios-safari' ||
    value === 'ios-wechat' ||
    value === 'android-native' ||
    value === 'android-browser' ||
    value === 'android-wechat'
  );
}

function readInitialDevMockMode(realEnv: InstallEnvironment): DevInstallMockMode {
  if (!import.meta.env.DEV || typeof window === 'undefined') return 'off';
  try {
    const queryMode = new URLSearchParams(window.location.search).get('mockInstall');
    if (isValidDevMockMode(queryMode)) return queryMode;
    const saved = window.sessionStorage.getItem(DEV_MOCK_STORAGE_KEY);
    if (isValidDevMockMode(saved)) return saved;
  } catch {
    // Ignore storage access errors
  }
  // In DEV desktop preview, default to iOS Safari mock so the lightweight banner is immediately previewable.
  return !realEnv.isMobile && !realEnv.isStandalone ? 'ios-safari' : 'off';
}

export interface PWAInstallState {
  env: InstallEnvironment;
  isInstalled: boolean;
  isInstallable: boolean;
  isEligible: boolean;
  showLightBanner: boolean;
  canShowProfileEntry: boolean;
  devMockMode: DevInstallMockMode;
  setDevMockMode: (mode: DevInstallMockMode) => void;
  promptNativeInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  dismissBanner: () => void;
}

export interface UsePWAInstallOptions {
  /** Global super-admin switch controlling whether the install banner is enabled site-wide. */
  bannerEnabled?: boolean;
}

export function usePWAInstall(options?: UsePWAInstallOptions): PWAInstallState {
  const bannerEnabled = options?.bannerEnabled ?? true;
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectIsStandalone());
  const [hasManifest, setHasManifest] = useState<boolean>(() => hasWebAppManifest());
  const [bannerDismissed, setBannerDismissed] = useState<boolean>(() =>
    isInstallBannerDismissed(),
  );
  const sessionDismissedAtRef = useRef<number | null>(null);

  const realEnv = useMemo(
    () => detectInstallEnvironment({ isStandalone: isInstalled }),
    [isInstalled],
  );

  const [devMockMode, setDevMockModeState] = useState<DevInstallMockMode>(() =>
    readInitialDevMockMode(realEnv),
  );

  const isMockActive = import.meta.env.DEV && devMockMode !== 'off';
  const env: InstallEnvironment = isMockActive ? DEV_MOCK_ENV_MAP[devMockMode] : realEnv;

  useEffect(() => {
    if (typeof window === 'undefined') return;

    setIsInstalled(detectIsStandalone());
    setHasManifest(hasWebAppManifest());

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      track('pwa_install', { source: 'appinstalled' });
    };

    const mql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    mql?.addEventListener?.('change', handleDisplayModeChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      mql?.removeEventListener?.('change', handleDisplayModeChange);
    };
  }, []);

  // Re-evaluate persisted 7-day cooldown when global toggle turns ON or user returns to the tab.
  // Never clears or resets the user's cooldown: within 7 days stays dismissed; >= 7 days becomes eligible again.
  useEffect(() => {
    if (isMockActive || typeof document === 'undefined') return;
    const syncDismissState = () => {
      const sessionStillCooling =
        sessionDismissedAtRef.current !== null &&
        Date.now() - sessionDismissedAtRef.current < INSTALL_BANNER_DISMISS_COOLDOWN_MS;
      setBannerDismissed(sessionStillCooling || isInstallBannerDismissed());
    };
    if (bannerEnabled) {
      syncDismissState();
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncDismissState();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [bannerEnabled, isMockActive]);

  const setDevMockMode = useCallback((mode: DevInstallMockMode) => {
    if (!import.meta.env.DEV) return;
    setDevMockModeState(mode);
    if (mode !== 'off') {
      setBannerDismissed(false);
    }
    try {
      window.sessionStorage.setItem(DEV_MOCK_STORAGE_KEY, mode);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const promptNativeInstall = useCallback(async (): Promise<
    'accepted' | 'dismissed' | 'unavailable'
  > => {
    if (isMockActive && devMockMode === 'android-native') {
      return 'unavailable';
    }
    if (!deferredPrompt) return 'unavailable';
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
        setDeferredPrompt(null);
        track('pwa_install', { source: 'native_prompt' });
        return 'accepted';
      }
      return 'dismissed';
    } catch {
      return 'unavailable';
    }
  }, [deferredPrompt, devMockMode, isMockActive]);

  const dismissBanner = useCallback(() => {
    if (!isMockActive) {
      sessionDismissedAtRef.current = Date.now();
      persistInstallBannerDismiss();
    }
    setBannerDismissed(true);
  }, [isMockActive]);

  const isSecureContext =
    typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false;
  const isInstallable = isMockActive
    ? devMockMode === 'android-native'
    : Boolean(deferredPrompt) && !isInstalled;
  const isEligible = isMockActive
    ? true
    : isPwaInstallEligible({
        env: realEnv,
        hasDeferredPrompt: isInstallable,
        isSecureContext,
        hasManifest,
      });
  const showLightBanner = isMockActive
    ? bannerEnabled && isEligible && !bannerDismissed
    : shouldShowInstallBanner({
        globalEnabled: bannerEnabled,
        isEligible,
        sessionDismissed: bannerDismissed,
      });
  const canShowProfileEntry = isEligible;

  return {
    env,
    isInstalled: isMockActive ? false : isInstalled,
    isInstallable,
    isEligible,
    showLightBanner,
    canShowProfileEntry,
    devMockMode,
    setDevMockMode,
    promptNativeInstall,
    dismissBanner,
  };
}
