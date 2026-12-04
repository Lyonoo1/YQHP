import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  detectInstallEnvironment,
  detectIsStandalone,
  hasWebAppManifest,
  isInstallBannerDismissed,
  isPwaInstallEligible,
  persistInstallBannerDismiss,
  type InstallEnvironment,
} from './pwaInstall';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface PWAInstallState {
  env: InstallEnvironment;
  isInstalled: boolean;
  isInstallable: boolean;
  isEligible: boolean;
  showLightBanner: boolean;
  canShowProfileEntry: boolean;
  promptNativeInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  dismissBanner: () => void;
}

export function usePWAInstall(): PWAInstallState {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectIsStandalone());
  const [hasManifest, setHasManifest] = useState<boolean>(() => hasWebAppManifest());
  const [bannerDismissed, setBannerDismissed] = useState<boolean>(() =>
    isInstallBannerDismissed(),
  );

  const env = useMemo(
    () => detectInstallEnvironment({ isStandalone: isInstalled }),
    [isInstalled],
  );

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

  const promptNativeInstall = useCallback(async (): Promise<
    'accepted' | 'dismissed' | 'unavailable'
  > => {
    if (!deferredPrompt) return 'unavailable';
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
        setDeferredPrompt(null);
        return 'accepted';
      }
      return 'dismissed';
    } catch {
      return 'unavailable';
    }
  }, [deferredPrompt]);

  const dismissBanner = useCallback(() => {
    persistInstallBannerDismiss();
    setBannerDismissed(true);
  }, []);

  const isSecureContext =
    typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false;
  const isInstallable = Boolean(deferredPrompt) && !isInstalled;
  const isEligible = isPwaInstallEligible({
    env,
    hasDeferredPrompt: isInstallable,
    isSecureContext,
    hasManifest,
  });
  const showLightBanner = isEligible && !bannerDismissed;
  const canShowProfileEntry = isEligible;

  return {
    env,
    isInstalled,
    isInstallable,
    isEligible,
    showLightBanner,
    canShowProfileEntry,
    promptNativeInstall,
    dismissBanner,
  };
}
