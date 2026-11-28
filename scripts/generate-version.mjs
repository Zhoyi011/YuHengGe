import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const pkgPath = path.join(rootDir, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

function parseArgs(argv) {
  const args = {};
  for (const item of argv) {
    if (item.startsWith('--')) {
      const eqIdx = item.indexOf('=');
      if (eqIdx !== -1) {
        args[item.slice(2, eqIdx)] = item.slice(eqIdx + 1);
      } else {
        args[item.slice(2)] = 'true';
      }
    }
  }
  return args;
}

function toVersionCode(semver) {
  const cleaned = String(semver || '1.0.0').replace(/^v/i, '').split('-')[0];
  const parts = cleaned.split('.').map((n) => parseInt(n, 10) || 0);
  const major = parts[0] || 0;
  const minor = parts[1] || 0;
  const patch = parts[2] || 0;
  return major * 10000 + minor * 100 + patch;
}

const args = parseArgs(process.argv.slice(2));
const rawVersion = args.version || process.env.APP_VERSION || process.env.RELEASE_VERSION || pkg.version || '1.0.0';
const version = rawVersion.replace(/^v/i, '').trim() || '1.0.0';
const releaseTag = args.tag || process.env.RELEASE_TAG || `v${version}`;
const repo = args.repo || process.env.GITHUB_REPOSITORY || 'Zhoyi011/YuHengGe';
const mandatory = (args.mandatory || process.env.FORCE_UPDATE || 'false').toLowerCase() === 'true';
const scanDir = args['scan-dir'] ? path.resolve(rootDir, args['scan-dir']) : null;
const outFile = args.out
  ? path.resolve(rootDir, args.out)
  : path.join(rootDir, 'public', 'version.json');

let existingManifest = null;
try {
  if (fs.existsSync(outFile)) {
    existingManifest = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  }
} catch {
  existingManifest = null;
}

const sameVersionExisting = existingManifest && String(existingManifest.version || '').replace(/^v/i, '') === version
  ? existingManifest
  : null;

const resolvedMandatory =
  args.mandatory !== undefined || process.env.FORCE_UPDATE !== undefined
    ? mandatory
    : Boolean(sameVersionExisting?.mandatory ?? false);

const DEFAULT_RELEASE_NOTES =
  '全平台稳定性优化与版本自动更新机制升级，提升离线缓存可靠性与跨端阅读体验。';

const resolvedReleaseNotes =
  args.notes ||
  process.env.RELEASE_NOTES ||
  sameVersionExisting?.releaseNotes ||
  DEFAULT_RELEASE_NOTES;

function findArtifact(matcher, fallbackName) {
  if (scanDir && fs.existsSync(scanDir)) {
    const files = fs.readdirSync(scanDir);
    const hit = files.find((name) => matcher(name));
    if (hit) {
      const fullPath = path.join(scanDir, hit);
      const stat = fs.statSync(fullPath);
      return {
        filename: hit,
        sizeBytes: stat.size,
      };
    }
  }
  return {
    filename: fallbackName,
    sizeBytes: 0,
  };
}

const androidRelease = findArtifact(
  (f) => f.endsWith('.apk') && !f.toLowerCase().includes('debug'),
  `YuHengGe-${version}-android-release.apk`,
);
const androidDebug = findArtifact(
  (f) => f.endsWith('.apk') && f.toLowerCase().includes('debug'),
  `YuHengGe-${version}-android-debug.apk`,
);
const windowsSetup = findArtifact(
  (f) => f.endsWith('.exe') && !f.toLowerCase().includes('portable'),
  `YuHengGe-${version}-win-x64-setup.exe`,
);
const windowsPortable = findArtifact(
  (f) => f.endsWith('.exe') && f.toLowerCase().includes('portable'),
  `YuHengGe-${version}-win-x64-portable.exe`,
);
const linuxAppImage = findArtifact(
  (f) => f.endsWith('.AppImage'),
  `YuHengGe-${version}-linux-x86_64.AppImage`,
);
const linuxDeb = findArtifact(
  (f) => f.endsWith('.deb'),
  `YuHengGe-${version}-linux-amd64.deb`,
);

const downloadBase = `https://github.com/${repo}/releases/download/${releaseTag}`;
const latestBase = `https://github.com/${repo}/releases/latest/download`;

const manifest = {
  appName: '欲衡阁',
  packageName: pkg.name || 'yuhengge-reading',
  version,
  versionCode: toVersionCode(version),
  releaseTag,
  buildTime: new Date().toISOString(),
  mandatory: resolvedMandatory,
  releaseNotes: resolvedReleaseNotes,
  repo,
  releasePageUrl: `https://github.com/${repo}/releases/tag/${releaseTag}`,
  latestReleaseUrl: `https://github.com/${repo}/releases/latest`,
  platforms: {
    android: {
      label: 'Android 客户端 (.apk)',
      filename: androidRelease.filename,
      downloadUrl: `${downloadBase}/${encodeURIComponent(androidRelease.filename)}`,
      fallbackUrl: `${latestBase}/${encodeURIComponent(androidRelease.filename)}`,
      debugFilename: androidDebug.filename,
      debugDownloadUrl: `${downloadBase}/${encodeURIComponent(androidDebug.filename)}`,
      sizeBytes: androidRelease.sizeBytes,
    },
    windows: {
      label: 'Windows 桌面版安装包 (.exe)',
      filename: windowsSetup.filename,
      downloadUrl: `${downloadBase}/${encodeURIComponent(windowsSetup.filename)}`,
      fallbackUrl: `${latestBase}/${encodeURIComponent(windowsSetup.filename)}`,
      portableFilename: windowsPortable.filename,
      portableDownloadUrl: `${downloadBase}/${encodeURIComponent(windowsPortable.filename)}`,
      sizeBytes: windowsSetup.sizeBytes,
    },
    linuxAppImage: {
      label: 'Linux 便携镜像 (.AppImage)',
      filename: linuxAppImage.filename,
      downloadUrl: `${downloadBase}/${encodeURIComponent(linuxAppImage.filename)}`,
      fallbackUrl: `${latestBase}/${encodeURIComponent(linuxAppImage.filename)}`,
      sizeBytes: linuxAppImage.sizeBytes,
    },
    linuxDeb: {
      label: 'Linux Debian/Ubuntu 安装包 (.deb)',
      filename: linuxDeb.filename,
      downloadUrl: `${downloadBase}/${encodeURIComponent(linuxDeb.filename)}`,
      fallbackUrl: `${latestBase}/${encodeURIComponent(linuxDeb.filename)}`,
      sizeBytes: linuxDeb.sizeBytes,
    },
    pwa: {
      label: 'PWA 渐进式网页应用',
      webUrl: '/',
      supportsOffline: true,
    },
  },
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(`Generated version manifest at ${outFile} (v${version})`);
