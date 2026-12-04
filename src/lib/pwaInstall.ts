export type DevicePlatform = 'ios' | 'android' | 'desktop';

export type BrowserKind =
  | 'wechat'
  | 'qq'
  | 'in-app'
  | 'safari'
  | 'chrome'
  | 'edge'
  | 'firefox'
  | 'samsung'
  | 'huawei'
  | 'xiaomi'
  | 'oppo'
  | 'vivo'
  | 'quark'
  | 'uc'
  | 'other';

export interface InstallEnvironmentInput {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  isStandalone?: boolean;
}

export interface InstallEnvironment {
  platform: DevicePlatform;
  browser: BrowserKind;
  isMobile: boolean;
  isStandalone: boolean;
  isInApp: boolean;
}

export type GuideStepIcon =
  | 'more-horizontal'
  | 'more-vertical'
  | 'menu'
  | 'safari-share'
  | 'add-home'
  | 'browser-open';

export interface InstallGuideStep {
  icon: GuideStepIcon;
  title: string;
  detail: string;
}

export interface InstallGuideContent {
  badgeLabel: string;
  headline: string;
  subtitle: string;
  bannerText: string;
  steps: InstallGuideStep[];
  tip: string | null;
  showCopyLink: boolean;
}

export const INSTALL_BANNER_DISMISS_KEY = 'yqhp_a2hs_banner_dismissed_at_v1';
export const INSTALL_BANNER_DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export function detectIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const matchStandalone =
    typeof window.matchMedia === 'function' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches ||
      window.matchMedia('(display-mode: minimal-ui)').matches);
  const navStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return Boolean(matchStandalone || navStandalone);
}

export function detectInstallEnvironment(
  input?: Partial<InstallEnvironmentInput>,
): InstallEnvironment {
  const ua =
    input?.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const platformStr =
    input?.platform ?? (typeof navigator !== 'undefined' ? navigator.platform : '');
  const maxTouchPoints =
    input?.maxTouchPoints ??
    (typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0);
  const isStandalone = input?.isStandalone ?? detectIsStandalone();

  const isIOS =
    /iphone|ipad|ipod/i.test(ua) || (platformStr === 'MacIntel' && maxTouchPoints > 1);
  const isAndroid =
    !isIOS && /android|harmonyos|openharmony|hmsbrowser/i.test(ua);
  const platform: DevicePlatform = isIOS ? 'ios' : isAndroid ? 'android' : 'desktop';

  let browser: BrowserKind = 'other';
  if (/micromessenger|wxwork/i.test(ua)) {
    browser = 'wechat';
  } else if (/\bqq\/\d|mqqbrowser.*qbwebviewtype/i.test(ua)) {
    browser = 'qq';
  } else if (
    /weibo|dingtalk|alipayclient|bytedancewebview|aweme|lark|feishu|xhs|xiaohongshu|baiduboxapp/i.test(
      ua,
    )
  ) {
    browser = 'in-app';
  } else if (/quark/i.test(ua)) {
    browser = 'quark';
  } else if (/ucbrowser|ucweb/i.test(ua)) {
    browser = 'uc';
  } else if (/huaweibrowser|hbpc|hmsbrowser/i.test(ua)) {
    browser = 'huawei';
  } else if (/miuibrowser|xiaomi/i.test(ua)) {
    browser = 'xiaomi';
  } else if (/heytapbrowser|oppobrowser/i.test(ua)) {
    browser = 'oppo';
  } else if (/vivobrowser/i.test(ua)) {
    browser = 'vivo';
  } else if (/samsungbrowser/i.test(ua)) {
    browser = 'samsung';
  } else if (/edg|edga|edgios/i.test(ua)) {
    browser = 'edge';
  } else if (/firefox|fxios/i.test(ua)) {
    browser = 'firefox';
  } else if (/crios|chrome/i.test(ua)) {
    browser = 'chrome';
  } else if (isIOS && /safari/i.test(ua)) {
    browser = 'safari';
  }

  const isInApp = browser === 'wechat' || browser === 'qq' || browser === 'in-app';
  const isMobile = platform === 'ios' || platform === 'android';

  return {
    platform,
    browser,
    isMobile,
    isStandalone,
    isInApp,
  };
}

export function hasWebAppManifest(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('link[rel="manifest"]'));
}

/**
 * 判定当前环境是否处于“未安装且符合 PWA 安装条件”：
 * 1. 已处于 standalone / fullscreen / minimal-ui 安装态 → 始终返回 false；
 * 2. 浏览器主动触发了 beforeinstallprompt（安卓/桌面 Chrome、Edge、三星等）→ 明确符合 PWA 安装条件；
 * 3. 不支持 beforeinstallprompt 的移动端浏览器（iOS Safari、微信/QQ、华为/小米/OPPO/vivo 等）
 *    → 仅在安全上下文（HTTPS/localhost）且存在 Web App Manifest 时返回 true。
 */
export function isPwaInstallEligible(params: {
  env: InstallEnvironment;
  hasDeferredPrompt: boolean;
  isSecureContext: boolean;
  hasManifest: boolean;
}): boolean {
  const { env, hasDeferredPrompt, isSecureContext, hasManifest } = params;
  if (env.isStandalone) return false;
  if (hasDeferredPrompt) return true;
  return env.isMobile && isSecureContext && hasManifest;
}

export function getInstallGuideContent(
  env: InstallEnvironment,
  hasNativePrompt = false,
): InstallGuideContent {
  const headline = '添加到手机桌面';
  const subtitle = '桌面图标一键直达，全屏无上下遮挡';

  if (env.isInApp) {
    const appLabel =
      env.browser === 'wechat'
        ? '微信内打开'
        : env.browser === 'qq'
          ? 'QQ 内打开'
          : '应用内打开';

    if (env.platform === 'ios') {
      return {
        badgeLabel: `iPhone · ${appLabel}`,
        headline,
        subtitle,
        bannerText: '添加到桌面，摆脱微信上下遮挡',
        steps: [
          {
            icon: 'more-horizontal',
            title: '在 Safari 中打开',
            detail: '点击右上角「···」，选择「在默认浏览器中打开」',
          },
          {
            icon: 'safari-share',
            title: '添加到主屏幕',
            detail: '在 Safari 底部点「分享」图标，选择「添加到主屏幕」',
          },
        ],
        tip: '如果右上角没有浏览器选项，可点下方「复制网址」后粘贴到 Safari 打开',
        showCopyLink: true,
      };
    }

    return {
      badgeLabel: `安卓 · ${appLabel}`,
      headline,
      subtitle,
      bannerText: '添加到桌面，摆脱微信上下遮挡',
      steps: [
        {
          icon: 'more-horizontal',
          title: '在系统浏览器打开',
          detail: '点击右上角「···」，选择「在浏览器打开」',
        },
        {
          icon: 'add-home',
          title: '添加到桌面',
          detail: '打开后点浏览器菜单，选择「添加到主屏幕 / 添加到桌面」',
        },
      ],
      tip: '如在手机桌面未看到图标，请在系统设置中允许浏览器「创建桌面快捷方式」',
      showCopyLink: true,
    };
  }

  if (env.platform === 'ios') {
    if (env.browser === 'safari') {
      return {
        badgeLabel: 'iPhone · Safari',
        headline,
        subtitle,
        bannerText: '添加到桌面，全屏看评分无遮挡',
        steps: [
          {
            icon: 'safari-share',
            title: '点击底部「分享」按钮',
            detail: '在 Safari 底部工具栏中间找到带向上箭头的分享图标',
          },
          {
            icon: 'add-home',
            title: '选择「添加到主屏幕」',
            detail: '向上轻滑菜单点击「添加到主屏幕」，再点右上角「添加」',
          },
        ],
        tip: null,
        showCopyLink: false,
      };
    }

    const iosBrowserLabel =
      env.browser === 'chrome'
        ? 'Chrome'
        : env.browser === 'edge'
          ? 'Edge'
          : env.browser === 'quark'
            ? '夸克'
            : env.browser === 'uc'
              ? 'UC 浏览器'
              : '第三方浏览器';

    return {
      badgeLabel: `iPhone · ${iosBrowserLabel}`,
      headline,
      subtitle,
      bannerText: '添加到桌面，全屏看评分无遮挡',
      steps: [
        {
          icon: 'safari-share',
          title: '点击浏览器「分享」按钮',
          detail: '在地址栏右侧或底部菜单中找到「分享」图标',
        },
        {
          icon: 'add-home',
          title: '选择「添加到主屏幕」',
          detail: '在系统菜单中点「添加到主屏幕」即可生成桌面图标',
        },
      ],
      tip: '若当前浏览器不支持添加，点下方「复制网址」到系统自带 Safari 打开即可',
      showCopyLink: true,
    };
  }

  if (env.platform === 'android') {
    const androidTip =
      '若添加后桌面未出现图标，请在手机「设置 → 应用权限」中开启浏览器的「创建桌面快捷方式」';

    if (hasNativePrompt) {
      return {
        badgeLabel: '安卓 · 一键添加',
        headline,
        subtitle,
        bannerText: '添加到桌面，全屏看评分无遮挡',
        steps: [
          {
            icon: 'add-home',
            title: '点击下方「一键添加到桌面」',
            detail: '在弹出的系统确认窗中点击「安装 / 添加」即可完成',
          },
        ],
        tip: androidTip,
        showCopyLink: false,
      };
    }

    if (env.browser === 'chrome' || env.browser === 'edge') {
      const name = env.browser === 'chrome' ? 'Chrome' : 'Edge';
      return {
        badgeLabel: `安卓 · ${name}`,
        headline,
        subtitle,
        bannerText: '添加到桌面，全屏看评分无遮挡',
        steps: [
          {
            icon: 'more-vertical',
            title: '点击右上角「⋮」菜单',
            detail: `在 ${name} 右上角（或底部工具栏）打开更多菜单`,
          },
          {
            icon: 'add-home',
            title: '点击「添加到主屏幕」',
            detail: '选择「添加到主屏幕」或「安装应用」，确认后即出现在桌面',
          },
        ],
        tip: androidTip,
        showCopyLink: false,
      };
    }

    const brandLabelMap: Partial<Record<BrowserKind, string>> = {
      huawei: '华为 / 鸿蒙浏览器',
      xiaomi: '小米浏览器',
      oppo: 'OPPO 浏览器',
      vivo: 'vivo 浏览器',
      samsung: '三星浏览器',
      quark: '夸克浏览器',
      uc: 'UC 浏览器',
      firefox: 'Firefox',
    };
    const brandLabel = brandLabelMap[env.browser] ?? '安卓浏览器';

    return {
      badgeLabel: brandLabel,
      headline,
      subtitle,
      bannerText: '添加到桌面，全屏看评分无遮挡',
      steps: [
        {
          icon: 'menu',
          title: '打开浏览器底部菜单',
          detail: '点击底部「≡」或「···」更多菜单按钮',
        },
        {
          icon: 'add-home',
          title: '添加到桌面 / 主屏幕',
          detail: '在菜单或「工具箱 / 添加书签」中选择「添加到桌面」或「发送到桌面」',
        },
      ],
      tip: androidTip,
      showCopyLink: false,
    };
  }

  return {
    badgeLabel: '桌面端浏览器',
    headline: '安装到桌面',
    subtitle: '独立窗口打开园区虎扑，随时查看实时评分与约球房',
    bannerText: '安装到桌面，独立窗口直达',
    steps: [
      {
        icon: 'add-home',
        title: '在地址栏右侧点击安装图标',
        detail: '或点击浏览器右上角菜单，选择「安装园区虎扑 / 创建快捷方式」',
      },
    ],
    tip: null,
    showCopyLink: false,
  };
}

export function isInstallBannerDismissed(
  nowMs = Date.now(),
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(INSTALL_BANNER_DISMISS_KEY);
    if (!raw) return false;
    const dismissedAt = Number(raw);
    if (!Number.isFinite(dismissedAt) || dismissedAt <= 0) return false;
    return nowMs - dismissedAt < INSTALL_BANNER_DISMISS_COOLDOWN_MS;
  } catch {
    return false;
  }
}

export function persistInstallBannerDismiss(
  nowMs = Date.now(),
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
): void {
  if (!storage) return;
  try {
    storage.setItem(INSTALL_BANNER_DISMISS_KEY, String(nowMs));
  } catch {
    // Ignore storage write errors in private mode
  }
}
