import type { TrackEnv } from '../../shared/trackEvents';
import { detectInstallEnvironment, type InstallEnvironmentInput } from '../pwaInstall';

export interface CollectTrackEnvOptions {
  viewport?: string;
  installEnv?: Partial<InstallEnvironmentInput>;
}

function getViewportSize(): string {
  if (typeof window === 'undefined') {
    return '0x0';
  }
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (
    typeof width === 'number' &&
    Number.isFinite(width) &&
    typeof height === 'number' &&
    Number.isFinite(height)
  ) {
    return `${Math.max(0, Math.round(width))}x${Math.max(0, Math.round(height))}`;
  }
  return '0x0';
}

export function collectTrackEnv(options?: CollectTrackEnvOptions): TrackEnv {
  const hasWindow = typeof window !== 'undefined';
  const canDetectStandalone = hasWindow && typeof window.navigator !== 'undefined';
  const env = detectInstallEnvironment(
    canDetectStandalone
      ? options?.installEnv
      : { isStandalone: false, ...options?.installEnv },
  );

  const viewport =
    typeof options?.viewport === 'string' && options.viewport.trim()
      ? options.viewport.trim()
      : getViewportSize();

  return {
    standalone: env.isStandalone,
    os: env.platform,
    browser: env.browser,
    in_wechat: env.browser === 'wechat',
    viewport,
  };
}
