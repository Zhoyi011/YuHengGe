import { RuntimeEnvironment } from './platform';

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

export type ManifestSource = 'github' | 'local';

export type UpdateCheckErrorReason =
  | 'offline'
  | 'timeout'
  | 'rate-limit'
  | 'not-found'
  | 'invalid-response'
  | 'network';

export class UpdateCheckError extends Error {
  reason: UpdateCheckErrorReason;

  constructor(message: string, reason: UpdateCheckErrorReason) {
    super(message);
    this.name = 'UpdateCheckError';
    this.reason = reason;
  }
}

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
  runtime?: RuntimeEnvironment;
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

export const CURRENT_APP_VERSION = (import.meta.env.VITE_APP_VERSION || '1.0.0').replace(/^v/i, '');
export const DEFAULT_GITHUB_REPO = import.meta.env.VITE_GITHUB_REPO || 'Zhoyi011/YuHengGe';

const FETCH_TIMEOUT_MS = 6500;

export function getGitHubReleasesPageUrl(repo = DEFAULT_GITHUB_REPO): string {
  return `https://github.com/${repo}/releases/latest`;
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

function mapGitHubReleaseToManifest(gh: GitHubReleaseResponse, repo = DEFAULT_GITHUB_REPO): VersionManifest {
  const ghVersion = (gh.tag_name || '').replace(/^v/i, '').trim() || CURRENT_APP_VERSION;
  const base = buildFallbackManifest(ghVersion, repo);
  const releaseTag = gh.tag_name || base.releaseTag;
  const assets = Array.isArray(gh.assets) ? gh.assets : [];

  const pick = (predicate: (name: string) => boolean) => assets.find((a) => predicate(a.name));

  const apkRelease = pick((n) => n.endsWith('.apk') && !n.toLowerCase().includes('debug'));
  const apkDebug = pick((n) => n.endsWith('.apk') && n.toLowerCase().includes('debug'));
  const winSetup = pick((n) => n.endsWith('.exe') && !n.toLowerCase().includes('portable'));
  const winPortable = pick((n) => n.endsWith('.exe') && n.toLowerCase().includes('portable'));
  const appImage = pick((n) => n.endsWith('.AppImage'));
  const deb = pick((n) => n.endsWith('.deb'));

  const releaseNotes = gh.body?.trim() || base.releaseNotes;
  const mandatory = /\[强制更新\]|\[mandatory\]/i.test(releaseNotes);

  return {
    ...base,
    version: ghVersion,
    releaseTag,
    buildTime: gh.published_at || base.buildTime,
    mandatory,
    releaseNotes,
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

async function fetchLatestGitHubReleaseStrict(repo = DEFAULT_GITHUB_REPO): Promise<GitHubReleaseResponse> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new UpdateCheckError(
      '当前设备处于离线状态，无法拉取 GitHub Releases 资源，请联网后重试。',
      'offline'
    );
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
      },
    });

    if (!res.ok) {
      if (res.status === 403 || res.status === 429) {
        throw new UpdateCheckError(
          '访问 GitHub Releases 接口过于频繁，请稍后再试或直接前往 GitHub Releases 页面查看。',
          'rate-limit'
        );
      }
      if (res.status === 404) {
        throw new UpdateCheckError(
          '暂未从 GitHub 读取到已发布的 Release 版本信息，可直接前往 GitHub Releases 页面查看。',
          'not-found'
        );
      }
      throw new UpdateCheckError(
        `获取 GitHub Releases 信息失败（状态码 ${res.status}），可点击重试或前往 GitHub 页面查看。`,
        'network'
      );
    }

    const rawText = await res.text();
    const trimmed = rawText.trimStart();
    if (!trimmed || trimmed.startsWith('<')) {
      throw new UpdateCheckError(
        'GitHub Releases 返回了非 JSON 响应，请检查网络环境后重试。',
        'invalid-response'
      );
    }

    let parsed: GitHubReleaseResponse;
    try {
      parsed = JSON.parse(rawText) as GitHubReleaseResponse;
    } catch {
      throw new UpdateCheckError(
        '解析 GitHub Releases 数据失败，请稍后重试。',
        'invalid-response'
      );
    }

    if (!parsed || typeof parsed !== 'object' || typeof parsed.tag_name !== 'string' || !parsed.tag_name.trim()) {
      throw new UpdateCheckError(
        'GitHub Releases 返回的版本号格式无效，请稍后重试。',
        'invalid-response'
      );
    }

    return parsed;
  } catch (err: any) {
    if (err instanceof UpdateCheckError) {
      throw err;
    }
    if (err?.name === 'AbortError') {
      throw new UpdateCheckError(
        '连接 GitHub Releases 超时，当前显示默认下载链接，可重试或直接前往 GitHub 页面查看。',
        'timeout'
      );
    }
    throw new UpdateCheckError(
      '由于网络问题，暂无法直连 GitHub Releases，当前显示默认下载链接。',
      'network'
    );
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchLatestManifest(options?: { allowFallback?: boolean }): Promise<VersionManifest> {
  try {
    const ghRelease = await fetchLatestGitHubReleaseStrict(DEFAULT_GITHUB_REPO);
    return mapGitHubReleaseToManifest(ghRelease, DEFAULT_GITHUB_REPO);
  } catch (err) {
    if (options?.allowFallback) {
      return buildFallbackManifest(CURRENT_APP_VERSION, DEFAULT_GITHUB_REPO);
    }
    throw err;
  }
}
