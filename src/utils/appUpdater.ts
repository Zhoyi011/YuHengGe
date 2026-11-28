import { detectPlatformEnvironment, RuntimeEnvironment } from './platform';

export interface PlatformArtifactInfo {
  label: string;
  filename: string;
  downloadUrl: string;
  fallbackUrl?: string;
  debugFilename?: string;
  debugDownloadUrl?: string;
  portableFilename?: string;
  portableDownloadUrl?: string;
  sizeBytes?: number;
}

export type ManifestSource = 'vercel' | 'github' | 'local';

export interface VersionManifest {
  appName: string;
  packageName?: string;
  version: string;
  versionCode?: number;
  releaseTag: string;
  buildTime: string;
  mandatory: boolean;
  releaseNotes: string;
  repo: string;
  releasePageUrl: string;
  latestReleaseUrl: string;
  manifestSource?: ManifestSource;
  platforms: {
    android: PlatformArtifactInfo;
    windows: PlatformArtifactInfo;
    linuxAppImage: PlatformArtifactInfo;
    linuxDeb: PlatformArtifactInfo;
    pwa: {
      label: string;
      webUrl: string;
      supportsOffline: boolean;
    };
  };
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  swUpdateAvailable: boolean;
  mandatory: boolean;
  manifest: VersionManifest;
  manifestSource: ManifestSource;
  runtime: RuntimeEnvironment;
  recommendedActionLabel: string;
  recommendedDownloadUrl: string;
  checkedAt: string;
}

export const CURRENT_APP_VERSION = (import.meta.env.VITE_APP_VERSION || '1.0.0').replace(/^v/i, '');
export const DEFAULT_GITHUB_REPO = import.meta.env.VITE_GITHUB_REPO || 'Zhoyi011/YuHengGe';
export const DEFAULT_VERCEL_ORIGIN = 'https://yuhengge.vercel.app';

const DISMISSED_VERSION_KEY = 'yuhengge_dismissed_update_version';
const FETCH_TIMEOUT_MS = 5000;

export function resolveRemoteVersionManifestUrl(): string {
  const explicitUrl = (import.meta.env.VITE_VERSION_MANIFEST_URL || '').trim();
  if (explicitUrl) {
    if (/\.json(\?.*)?$/i.test(explicitUrl)) {
      return explicitUrl;
    }
    return `${explicitUrl.replace(/\/+$/, '')}/version.json`;
  }

  const apiBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  if (apiBase) {
    return `${apiBase}/version.json`;
  }

  return `${DEFAULT_VERCEL_ORIGIN}/version.json`;
}

export function buildFallbackManifest(version = CURRENT_APP_VERSION, repo = DEFAULT_GITHUB_REPO): VersionManifest {
  const cleanVer = version.replace(/^v/i, '') || '1.0.0';
  const tag = `v${cleanVer}`;
  const downloadBase = `https://github.com/${repo}/releases/download/${tag}`;
  const latestBase = `https://github.com/${repo}/releases/latest/download`;

  const androidFile = `YuHengGe-${cleanVer}-android-release.apk`;
  const androidDebugFile = `YuHengGe-${cleanVer}-android-debug.apk`;
  const winSetupFile = `YuHengGe-${cleanVer}-win-x64-setup.exe`;
  const winPortableFile = `YuHengGe-${cleanVer}-win-x64-portable.exe`;
  const linuxAppImageFile = `YuHengGe-${cleanVer}-linux-x86_64.AppImage`;
  const linuxDebFile = `YuHengGe-${cleanVer}-linux-amd64.deb`;

  return {
    appName: '欲衡阁',
    packageName: 'yuhengge-reading',
    version: cleanVer,
    releaseTag: tag,
    buildTime: new Date().toISOString(),
    mandatory: false,
    releaseNotes: '全端同步与体验优化更新。',
    repo,
    releasePageUrl: `https://github.com/${repo}/releases/tag/${tag}`,
    latestReleaseUrl: `https://github.com/${repo}/releases/latest`,
    manifestSource: 'local',
    platforms: {
      android: {
        label: 'Android 客户端 (.apk)',
        filename: androidFile,
        downloadUrl: `${downloadBase}/${encodeURIComponent(androidFile)}`,
        fallbackUrl: `${latestBase}/${encodeURIComponent(androidFile)}`,
        debugFilename: androidDebugFile,
        debugDownloadUrl: `${downloadBase}/${encodeURIComponent(androidDebugFile)}`,
      },
      windows: {
        label: 'Windows 桌面版安装包 (.exe)',
        filename: winSetupFile,
        downloadUrl: `${downloadBase}/${encodeURIComponent(winSetupFile)}`,
        fallbackUrl: `${latestBase}/${encodeURIComponent(winSetupFile)}`,
        portableFilename: winPortableFile,
        portableDownloadUrl: `${downloadBase}/${encodeURIComponent(winPortableFile)}`,
      },
      linuxAppImage: {
        label: 'Linux 便携镜像 (.AppImage)',
        filename: linuxAppImageFile,
        downloadUrl: `${downloadBase}/${encodeURIComponent(linuxAppImageFile)}`,
        fallbackUrl: `${latestBase}/${encodeURIComponent(linuxAppImageFile)}`,
      },
      linuxDeb: {
        label: 'Linux Debian/Ubuntu 安装包 (.deb)',
        filename: linuxDebFile,
        downloadUrl: `${downloadBase}/${encodeURIComponent(linuxDebFile)}`,
        fallbackUrl: `${latestBase}/${encodeURIComponent(linuxDebFile)}`,
      },
      pwa: {
        label: 'PWA 渐进式网页应用',
        webUrl: '/',
        supportsOffline: true,
      },
    },
  };
}

export function compareSemver(a: string, b: string): number {
  const parse = (val: string) =>
    String(val || '0.0.0')
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);

  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface GitHubAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  assets?: GitHubAsset[];
}

function normalizeRemoteManifest(raw: any, source: ManifestSource): VersionManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.version !== 'string' || !raw.version.trim()) return null;
  if (!raw.platforms || typeof raw.platforms !== 'object') return null;

  const cleanVersion = raw.version.replace(/^v/i, '').trim();
  if (!/^\d+\.\d+\.\d+/.test(cleanVersion)) return null;

  const repo = typeof raw.repo === 'string' && raw.repo.trim() ? raw.repo.trim() : DEFAULT_GITHUB_REPO;
  const defaults = buildFallbackManifest(cleanVersion, repo);

  const mergeArtifact = (
    incoming: Partial<PlatformArtifactInfo> | undefined,
    fallback: PlatformArtifactInfo
  ): PlatformArtifactInfo => ({
    ...fallback,
    ...(incoming && typeof incoming === 'object' ? incoming : {}),
    label: typeof incoming?.label === 'string' && incoming.label.trim() ? incoming.label : fallback.label,
    filename: typeof incoming?.filename === 'string' && incoming.filename.trim() ? incoming.filename : fallback.filename,
    downloadUrl:
      typeof incoming?.downloadUrl === 'string' && /^https?:\/\//i.test(incoming.downloadUrl)
        ? incoming.downloadUrl
        : fallback.downloadUrl,
  });

  return {
    ...defaults,
    appName: typeof raw.appName === 'string' && raw.appName.trim() ? raw.appName : defaults.appName,
    packageName: typeof raw.packageName === 'string' ? raw.packageName : defaults.packageName,
    version: cleanVersion,
    versionCode: typeof raw.versionCode === 'number' ? raw.versionCode : defaults.versionCode,
    releaseTag: typeof raw.releaseTag === 'string' && raw.releaseTag.trim() ? raw.releaseTag : defaults.releaseTag,
    buildTime: typeof raw.buildTime === 'string' && raw.buildTime.trim() ? raw.buildTime : defaults.buildTime,
    mandatory: Boolean(raw.mandatory),
    releaseNotes: typeof raw.releaseNotes === 'string' && raw.releaseNotes.trim() ? raw.releaseNotes.trim() : defaults.releaseNotes,
    repo,
    releasePageUrl:
      typeof raw.releasePageUrl === 'string' && /^https?:\/\//i.test(raw.releasePageUrl)
        ? raw.releasePageUrl
        : defaults.releasePageUrl,
    latestReleaseUrl:
      typeof raw.latestReleaseUrl === 'string' && /^https?:\/\//i.test(raw.latestReleaseUrl)
        ? raw.latestReleaseUrl
        : defaults.latestReleaseUrl,
    manifestSource: source,
    platforms: {
      android: mergeArtifact(raw.platforms.android, defaults.platforms.android),
      windows: mergeArtifact(raw.platforms.windows, defaults.platforms.windows),
      linuxAppImage: mergeArtifact(raw.platforms.linuxAppImage, defaults.platforms.linuxAppImage),
      linuxDeb: mergeArtifact(raw.platforms.linuxDeb, defaults.platforms.linuxDeb),
      pwa: {
        ...defaults.platforms.pwa,
        ...(raw.platforms.pwa && typeof raw.platforms.pwa === 'object' ? raw.platforms.pwa : {}),
      },
    },
  };
}

function mergeGitHubReleaseIntoManifest(base: VersionManifest, gh: GitHubReleaseResponse): VersionManifest {
  const ghVersion = (gh.tag_name || '').replace(/^v/i, '').trim();
  const releaseTag = gh.tag_name || base.releaseTag;
  const assets = Array.isArray(gh.assets) ? gh.assets : [];

  const pick = (predicate: (name: string) => boolean) => assets.find((a) => predicate(a.name));

  const apkRelease = pick((n) => n.endsWith('.apk') && !n.toLowerCase().includes('debug'));
  const apkDebug = pick((n) => n.endsWith('.apk') && n.toLowerCase().includes('debug'));
  const winSetup = pick((n) => n.endsWith('.exe') && !n.toLowerCase().includes('portable'));
  const winPortable = pick((n) => n.endsWith('.exe') && n.toLowerCase().includes('portable'));
  const appImage = pick((n) => n.endsWith('.AppImage'));
  const deb = pick((n) => n.endsWith('.deb'));

  const useNewVer = Boolean(ghVersion && compareSemver(ghVersion, base.version) >= 0);
  const nextVersion = useNewVer ? ghVersion : base.version;
  const nextNotes = useNewVer && gh.body?.trim() ? gh.body.trim() : base.releaseNotes;
  const nextMandatory = /\[强制更新\]|\[mandatory\]/i.test(nextNotes) ? true : base.mandatory;

  return {
    ...base,
    version: nextVersion,
    releaseTag: useNewVer ? releaseTag : base.releaseTag,
    buildTime: gh.published_at || base.buildTime,
    mandatory: nextMandatory,
    releaseNotes: nextNotes,
    releasePageUrl: gh.html_url || base.releasePageUrl,
    manifestSource: 'github',
    platforms: {
      ...base.platforms,
      android: {
        ...base.platforms.android,
        filename: apkRelease?.name || base.platforms.android.filename,
        downloadUrl: apkRelease?.browser_download_url || base.platforms.android.downloadUrl,
        debugFilename: apkDebug?.name || base.platforms.android.debugFilename,
        debugDownloadUrl: apkDebug?.browser_download_url || base.platforms.android.debugDownloadUrl,
        sizeBytes: apkRelease?.size || base.platforms.android.sizeBytes,
      },
      windows: {
        ...base.platforms.windows,
        filename: winSetup?.name || base.platforms.windows.filename,
        downloadUrl: winSetup?.browser_download_url || base.platforms.windows.downloadUrl,
        portableFilename: winPortable?.name || base.platforms.windows.portableFilename,
        portableDownloadUrl: winPortable?.browser_download_url || base.platforms.windows.portableDownloadUrl,
        sizeBytes: winSetup?.size || base.platforms.windows.sizeBytes,
      },
      linuxAppImage: {
        ...base.platforms.linuxAppImage,
        filename: appImage?.name || base.platforms.linuxAppImage.filename,
        downloadUrl: appImage?.browser_download_url || base.platforms.linuxAppImage.downloadUrl,
        sizeBytes: appImage?.size || base.platforms.linuxAppImage.sizeBytes,
      },
      linuxDeb: {
        ...base.platforms.linuxDeb,
        filename: deb?.name || base.platforms.linuxDeb.filename,
        downloadUrl: deb?.browser_download_url || base.platforms.linuxDeb.downloadUrl,
        sizeBytes: deb?.size || base.platforms.linuxDeb.sizeBytes,
      },
    },
  };
}

async function fetchJsonWithTimeout(url: string, headers?: Record<string, string>): Promise<any | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
      headers,
    });
    if (!res.ok) return null;
    const rawText = await res.text();
    const trimmed = rawText.trimStart();
    if (!trimmed || trimmed.startsWith('<')) return null;
    return JSON.parse(rawText);
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchRemoteVersionManifest(): Promise<VersionManifest | null> {
  const baseManifestUrl = resolveRemoteVersionManifestUrl();
  const cacheBustedUrl = `${baseManifestUrl}${baseManifestUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;
  const data = await fetchJsonWithTimeout(cacheBustedUrl);
  return normalizeRemoteManifest(data, 'vercel');
}

async function fetchLocalVersionManifest(): Promise<VersionManifest | null> {
  const data = await fetchJsonWithTimeout(`./version.json?t=${Date.now()}`);
  return normalizeRemoteManifest(data, 'local');
}

async function fetchLatestGitHubRelease(repo: string): Promise<GitHubReleaseResponse | null> {
  const data = await fetchJsonWithTimeout(`https://api.github.com/repos/${repo}/releases/latest`, {
    Accept: 'application/vnd.github+json',
  });
  if (!data || typeof data !== 'object' || typeof data.tag_name !== 'string') {
    return null;
  }
  return data as GitHubReleaseResponse;
}

export async function fetchLatestManifest(): Promise<VersionManifest> {
  // 1. Primary source: Vercel-hosted version.json (fast, high availability, no GitHub rate limit)
  const remoteManifest = await fetchRemoteVersionManifest();
  if (remoteManifest) {
    return remoteManifest;
  }

  // 2. Fallback: local baseline manifest + GitHub Releases API (only when primary fails/times out/invalid)
  const fallback = buildFallbackManifest();
  const localManifest = await fetchLocalVersionManifest();
  const baseManifest = localManifest ? { ...fallback, ...localManifest, manifestSource: 'local' as const } : fallback;

  const ghRelease = await fetchLatestGitHubRelease(baseManifest.repo || DEFAULT_GITHUB_REPO);
  if (ghRelease) {
    return mergeGitHubReleaseIntoManifest(baseManifest, ghRelease);
  }

  return baseManifest;
}

export async function checkForAppUpdates(swUpdateAvailable = false): Promise<UpdateCheckResult> {
  const manifest = await fetchLatestManifest();
  const env = detectPlatformEnvironment();
  const remoteNewer = compareSemver(manifest.version, CURRENT_APP_VERSION) > 0;

  let recommendedActionLabel = '刷新应用至最新版';
  let recommendedDownloadUrl = manifest.latestReleaseUrl;

  switch (env.runtime) {
    case 'android-apk':
      recommendedActionLabel = '下载新版 APK 安装包';
      recommendedDownloadUrl = manifest.platforms.android.downloadUrl;
      break;
    case 'windows-desktop':
      recommendedActionLabel = '下载新版 Windows 安装包 (.exe)';
      recommendedDownloadUrl = manifest.platforms.windows.downloadUrl;
      break;
    case 'linux-desktop':
      recommendedActionLabel = '下载新版 Linux AppImage';
      recommendedDownloadUrl = manifest.platforms.linuxAppImage.downloadUrl;
      break;
    case 'pwa-standalone':
    case 'web-browser':
      recommendedActionLabel = swUpdateAvailable ? '立即刷新应用新版' : '重新加载页面获取新版';
      recommendedDownloadUrl = manifest.releasePageUrl;
      break;
    default:
      recommendedActionLabel = '前往 Release 查看新版';
      recommendedDownloadUrl = manifest.releasePageUrl;
      break;
  }

  return {
    currentVersion: CURRENT_APP_VERSION,
    latestVersion: manifest.version,
    hasUpdate: remoteNewer || (swUpdateAvailable && !env.isNativeApp && !env.isDesktopApp),
    swUpdateAvailable,
    mandatory: Boolean(manifest.mandatory),
    manifest,
    manifestSource: manifest.manifestSource || 'local',
    runtime: env.runtime,
    recommendedActionLabel,
    recommendedDownloadUrl,
    checkedAt: new Date().toISOString(),
  };
}

export function isUpdateVersionDismissed(version: string): boolean {
  try {
    return window.localStorage.getItem(DISMISSED_VERSION_KEY) === version;
  } catch {
    return false;
  }
}

export function dismissUpdateVersion(version: string): void {
  try {
    window.localStorage.setItem(DISMISSED_VERSION_KEY, version);
  } catch {
    // ignore storage errors
  }
}

export async function applyWebOrPwaUpdate(): Promise<void> {
  const swHook = (window as unknown as { __yuhenggeUpdateSW?: (reloadPage?: boolean) => Promise<void> }).__yuhenggeUpdateSW;
  if (typeof swHook === 'function') {
    await swHook(true);
    return;
  }
  if ('serviceWorker' in navigator) {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.update()));
  }
  window.location.reload();
}
