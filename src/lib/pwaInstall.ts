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
  illustrationSrc: string | null;
  illustrationCaption: string | null;
}

export const INSTALL_BANNER_DISMISS_KEY = 'yqhp_a2hs_banner_dismissed_at_v1';
export const INSTALL_BANNER_DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export function detectIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const matchStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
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
  const rawStandalone = input?.isStandalone ?? detectIsStandalone();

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
  // 微信/QQ 等内置 WebView 有时会误报 standalone/minimal-ui，在应用内打开绝不视为已安装到桌面
  const isStandalone = isInApp ? false : rawStandalone;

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
 * 判定当前环境是否应展示「添加到桌面」引导：
 * 1. 已从桌面图标以独立窗口（standalone）打开 → 始终隐藏；
 * 2. 浏览器主动触发了 beforeinstallprompt（安卓/桌面 Chrome、Edge、三星等）→ 显示一键添加；
 * 3. 手机端浏览器（iOS Safari、微信/QQ 内置、华为/小米/OPPO/vivo 等，兼容 HTTP 与 HTTPS）→ 显示对应机型轻量引导。
 */
export function isPwaInstallEligible(params: {
  env: InstallEnvironment;
  hasDeferredPrompt: boolean;
  isSecureContext: boolean;
  hasManifest: boolean;
}): boolean {
  const { env, hasDeferredPrompt } = params;
  if (env.isStandalone) return false;
  if (hasDeferredPrompt) return true;
  return env.isMobile;
}

export const IOS_SHARE_ILLUSTRATION_ID = 'ios-share-guide';
const IOS_SHARE_ILLUSTRATION_CAPTION = '苹果「共享」弹窗示意（点「更多」展开后选「添加到主屏幕」）';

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
      const openBrowserDetail =
        env.browser === 'wechat'
          ? '点击右上角「···」，选择「在默认浏览器中打开」'
          : env.browser === 'qq'
            ? '点击右上角「···」，选择「用浏览器打开」'
            : '点击右上角「···」，选择「在 Safari 中打开」或「在浏览器打开」';

      return {
        badgeLabel: `iPhone · ${appLabel}`,
        headline,
        subtitle,
        bannerText:
          env.browser === 'wechat'
            ? '添加到桌面，摆脱微信上下遮挡'
            : '添加到桌面，全屏看评分无遮挡',
        steps: [
          {
            icon: 'more-horizontal',
            title: '在 Safari 浏览器中打开',
            detail: openBrowserDetail,
          },
          {
            icon: 'safari-share',
            title: '点「共享」→「添加到主屏幕」',
            detail:
              '在 Safari 底部点「共享」（或先点「···」→「共享」），展开「更多」并选择「添加到主屏幕」→「添加」',
          },
        ],
        tip: '如果右上角没有浏览器选项，可点下方「复制网址」后粘贴到 Safari 浏览器打开',
        showCopyLink: true,
        illustrationSrc: IOS_SHARE_ILLUSTRATION_ID,
        illustrationCaption: IOS_SHARE_ILLUSTRATION_CAPTION,
      };
    }

    const androidOpenDetail =
      env.browser === 'qq'
        ? '点击右上角「···」，选择「用浏览器打开」'
        : '点击右上角「···」，选择「在浏览器打开」';

    return {
      badgeLabel: `安卓 · ${appLabel}`,
      headline,
      subtitle,
      bannerText:
        env.browser === 'wechat'
          ? '添加到桌面，摆脱微信上下遮挡'
          : '添加到桌面，全屏看评分无遮挡',
      steps: [
        {
          icon: 'more-horizontal',
          title: '在系统浏览器打开',
          detail: androidOpenDetail,
        },
        {
          icon: 'add-home',
          title: '添加到桌面 / 主屏幕',
          detail: '打开后点击浏览器菜单（⋮ 或 ≡），选择「添加到主屏幕」或「添加到桌面」',
        },
      ],
      tip: '若添加后桌面未出现图标，请在手机「设置 → 应用权限」中允许浏览器「创建桌面快捷方式」',
      showCopyLink: true,
      illustrationSrc: null,
      illustrationCaption: null,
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
            title: '点击底部「共享」图标',
            detail: '点击 Safari 底部工具栏的「共享」（方框向上箭头）；若未直接显示，先点右下角「···」再点「共享」',
          },
          {
            icon: 'add-home',
            title: '展开「更多」→「添加到主屏幕」',
            detail: '在共享弹窗中点「更多」展开（旧版直接向下滑动），点击「添加到主屏幕」→ 右上角「添加」',
          },
        ],
        tip: null,
        showCopyLink: false,
        illustrationSrc: IOS_SHARE_ILLUSTRATION_ID,
        illustrationCaption: IOS_SHARE_ILLUSTRATION_CAPTION,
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
              : '浏览器';

    return {
      badgeLabel: `iPhone · ${iosBrowserLabel}`,
      headline,
      subtitle,
      bannerText: '添加到桌面，全屏看评分无遮挡',
      steps: [
        {
          icon: 'safari-share',
          title: '点击「共享」图标',
          detail: '在地址栏右侧或底部菜单中找到「共享」（方框向上箭头）图标',
        },
        {
          icon: 'add-home',
          title: '选择「添加到主屏幕」',
          detail: '在共享弹窗中展开「更多」（或向下滑动），点击「添加到主屏幕」→ 右上角「添加」',
        },
      ],
      tip: '若当前浏览器无此选项，点下方「复制网址」粘贴到系统自带 Safari 浏览器打开即可添加',
      showCopyLink: true,
      illustrationSrc: IOS_SHARE_ILLUSTRATION_ID,
      illustrationCaption: IOS_SHARE_ILLUSTRATION_CAPTION,
    };
  }

  if (env.platform === 'android') {
    const androidTip =
      '若添加后桌面未出现图标，请在手机「设置 → 应用权限」中允许浏览器「创建桌面快捷方式」';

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
            detail: '在弹出的系统确认窗中点击「安装」或「添加」，即可在桌面生成图标',
          },
        ],
        tip: androidTip,
        showCopyLink: false,
        illustrationSrc: null,
        illustrationCaption: null,
      };
    }

    if (env.browser === 'chrome') {
      return {
        badgeLabel: '安卓 · Chrome',
        headline,
        subtitle,
        bannerText: '添加到桌面，全屏看评分无遮挡',
        steps: [
          {
            icon: 'more-vertical',
            title: '点击右上角「⋮」菜单',
            detail: '点击 Chrome 地址栏右侧的「⋮」更多菜单',
          },
          {
            icon: 'add-home',
            title: '点击「添加到主屏幕」',
            detail: '选择「添加到主屏幕」（或「安装应用」），确认「添加 / 安装」即可',
          },
        ],
        tip: androidTip,
        showCopyLink: false,
        illustrationSrc: null,
        illustrationCaption: null,
      };
    }

    if (env.browser === 'edge') {
      return {
        badgeLabel: '安卓 · Edge',
        headline,
        subtitle,
        bannerText: '添加到桌面，全屏看评分无遮挡',
        steps: [
          {
            icon: 'menu',
            title: '点击底部「≡」菜单',
            detail: '点击 Edge 底部工具栏右侧的「≡」更多菜单',
          },
          {
            icon: 'add-home',
            title: '点击「添加到手机」',
            detail: '选择「添加到手机」（或「添加到主屏幕」），按提示确认即可',
          },
        ],
        tip: androidTip,
        showCopyLink: false,
        illustrationSrc: null,
        illustrationCaption: null,
      };
    }

    if (env.browser === 'samsung') {
      return {
        badgeLabel: '安卓 · 三星浏览器',
        headline,
        subtitle,
        bannerText: '添加到桌面，全屏看评分无遮挡',
        steps: [
          {
            icon: 'menu',
            title: '点击底部「≡」菜单',
            detail: '点击浏览器底部工具栏右侧的「≡」更多菜单',
          },
          {
            icon: 'add-home',
            title: '将页面添加至主屏幕',
            detail: '点击「将页面添加至」→「主屏幕」→「添加」即可',
          },
        ],
        tip: androidTip,
        showCopyLink: false,
        illustrationSrc: null,
        illustrationCaption: null,
      };
    }

    if (env.browser === 'firefox') {
      return {
        badgeLabel: '安卓 · Firefox',
        headline,
        subtitle,
        bannerText: '添加到桌面，全屏看评分无遮挡',
        steps: [
          {
            icon: 'more-vertical',
            title: '点击地址栏旁「⋮」菜单',
            detail: '打开 Firefox 浏览器更多菜单',
          },
          {
            icon: 'add-home',
            title: '点击「添加到主屏幕」',
            detail: '选择「添加到主屏幕」（或「安装」）并点击「添加」',
          },
        ],
        tip: androidTip,
        showCopyLink: false,
        illustrationSrc: null,
        illustrationCaption: null,
      };
    }

    return {
      badgeLabel: '安卓 · 浏览器',
      headline,
      subtitle,
      bannerText: '添加到桌面，全屏看评分无遮挡',
      steps: [
        {
          icon: 'menu',
          title: '打开浏览器更多菜单',
          detail: '点击浏览器底部「≡」或右上角「⋮ / ···」菜单按钮',
        },
        {
          icon: 'add-home',
          title: '添加到桌面 / 主屏幕',
          detail: '在菜单或「工具箱 / 添加书签」中找到「添加到桌面」「添加到主屏幕」或「发送到桌面」并确认',
        },
      ],
      tip: androidTip,
      showCopyLink: false,
      illustrationSrc: null,
      illustrationCaption: null,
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
    illustrationSrc: null,
    illustrationCaption: null,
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

/**
 * 综合判定是否展示顶部「添加到桌面」引导条：
 * - 全局开关关闭（globalEnabled === false）：所有用户一律不展示；
 * - 全局开关开启（globalEnabled === true）：严格沿用原有环境判定与 7 天冷却规则
 *   （已关闭且未满 7 天时，即便开关打开依然不展示；满 7 天或从未关闭时展示一次）。
 */
export function shouldShowInstallBanner(params: {
  globalEnabled: boolean;
  isEligible: boolean;
  sessionDismissed?: boolean;
  nowMs?: number;
  storage?: Pick<Storage, 'getItem'> | null;
}): boolean {
  if (!params.globalEnabled) return false;
  if (!params.isEligible) return false;
  if (params.sessionDismissed) return false;
  return !isInstallBannerDismissed(params.nowMs, params.storage);
}
