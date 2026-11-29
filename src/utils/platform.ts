import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';

export type RuntimeEnvironment =
  | 'android-apk'
  | 'ios-native'
  | 'windows-desktop'
  | 'linux-desktop'
  | 'macos-desktop'
  | 'pwa-standalone'
  | 'web-browser';

export type VisitorOS = 'android' | 'ios' | 'windows' | 'linux' | 'macos' | 'unknown';

export type RecommendedPlatformKey =
  | 'android'
  | 'windows'
  | 'linuxAppImage'
  | 'linuxDeb'
  | 'pwa';

export interface PlatformDetectionResult {
  runtime: RuntimeEnvironment;
  visitorOS: VisitorOS;
  isInstalledClient: boolean;
  isNativeApp: boolean;
  isDesktopApp: boolean;
  isPWAStandalone: boolean;
  recommendedKey: RecommendedPlatformKey;
  recommendedTitle: string;
  runtimeLabel: string;
}

export function isRunningPWAStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.matchMedia?.('(display-mode: window-controls-overlay)')?.matches ||
    window.matchMedia?.('(display-mode: minimal-ui)')?.matches ||
    nav.standalone === true
  );
}

export function detectVisitorOS(): VisitorOS {
  if (typeof navigator === 'undefined') return 'unknown';
  const ua = navigator.userAgent || '';
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || '';

  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua) || (/mac/i.test(platform) && navigator.maxTouchPoints > 1)) {
    return 'ios';
  }
  if (/win/i.test(platform) || /windows/i.test(ua)) return 'windows';
  if (/linux/i.test(platform) || (/linux|x11/i.test(ua) && !/android/i.test(ua))) {
    return 'linux';
  }
  if (/mac/i.test(platform) || /macintosh|mac os x/i.test(ua)) return 'macos';
  return 'unknown';
}

export function detectPlatformEnvironment(): PlatformDetectionResult {
  let isCapacitorNative = false;
  let capPlatform = '';

  try {
    isCapacitorNative = Capacitor.isNativePlatform();
    capPlatform = Capacitor.getPlatform();
  } catch {
    const winCap = typeof window !== 'undefined' ? (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor : undefined;
    isCapacitorNative = Boolean(winCap?.isNativePlatform?.());
    capPlatform = winCap?.getPlatform?.() || '';
  }

  const desktopBridge = typeof window !== 'undefined' ? window.yuhenggeDesktop : undefined;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isElectron = Boolean(desktopBridge?.isDesktop) || /electron/i.test(ua);
  const isPWAStandalone = !isCapacitorNative && !isElectron && isRunningPWAStandalone();
  const visitorOS = detectVisitorOS();

  let runtime: RuntimeEnvironment = 'web-browser';
  let runtimeLabel = '网页浏览器';

  if (isCapacitorNative) {
    if (capPlatform === 'ios') {
      runtime = 'ios-native';
      runtimeLabel = 'iOS 客户端';
    } else {
      runtime = 'android-apk';
      runtimeLabel = 'Android 客户端';
    }
  } else if (isElectron) {
    const deskPlatform = desktopBridge?.platform || (visitorOS === 'windows' ? 'win32' : visitorOS === 'linux' ? 'linux' : 'darwin');
    if (deskPlatform === 'win32') {
      runtime = 'windows-desktop';
      runtimeLabel = 'Windows 桌面端';
    } else if (deskPlatform === 'linux') {
      runtime = 'linux-desktop';
      runtimeLabel = 'Linux 桌面端';
    } else {
      runtime = 'macos-desktop';
      runtimeLabel = 'macOS 桌面端';
    }
  } else if (isPWAStandalone) {
    runtime = 'pwa-standalone';
    runtimeLabel = 'PWA 独立应用';
  }

  const isInstalledClient = isCapacitorNative || isElectron || isPWAStandalone;

  let recommendedKey: RecommendedPlatformKey = 'pwa';
  let recommendedTitle = 'PWA 桌面应用';

  if (visitorOS === 'android') {
    recommendedKey = 'android';
    recommendedTitle = 'Android 客户端 (.apk)';
  } else if (visitorOS === 'windows') {
    recommendedKey = 'windows';
    recommendedTitle = 'Windows 客户端 (.exe)';
  } else if (visitorOS === 'linux') {
    recommendedKey = 'linuxAppImage';
    recommendedTitle = 'Linux 客户端 (.AppImage / .deb)';
  } else if (visitorOS === 'ios' || visitorOS === 'macos') {
    recommendedKey = 'pwa';
    recommendedTitle = 'PWA 极速安装版';
  }

  return {
    runtime,
    visitorOS,
    isInstalledClient,
    isNativeApp: isCapacitorNative,
    isDesktopApp: isElectron,
    isPWAStandalone,
    recommendedKey,
    recommendedTitle,
    runtimeLabel,
  };
}

export function isSafeHttpUrl(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isSafeHttpUrl(url)) return;
  const cleanUrl = url.trim();

  if (typeof window !== 'undefined' && window.yuhenggeDesktop?.openExternal) {
    await window.yuhenggeDesktop.openExternal(cleanUrl);
    return;
  }

  let isNative = false;
  try {
    isNative = Capacitor.isNativePlatform();
  } catch {
    isNative = false;
  }

  if (isNative) {
    try {
      await Browser.open({ url: cleanUrl });
      return;
    } catch {
      // Fallback to anchor click if Browser plugin fails
    }
  }

  if (typeof document !== 'undefined') {
    const anchor = document.createElement('a');
    anchor.href = cleanUrl;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }
}

export function openDownloadUrl(url: string): void {
  void openExternalUrl(url);
}
