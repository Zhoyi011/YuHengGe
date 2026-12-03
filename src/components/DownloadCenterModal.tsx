import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  X,
  Download,
  Smartphone,
  Monitor,
  Terminal,
  Globe,
  Sparkles,
  ExternalLink,
  CheckCircle2,
  Loader2,
  Share,
  WifiOff,
  RefreshCw,
} from 'lucide-react';
import { detectPlatformEnvironment, openDownloadUrl, RecommendedPlatformKey } from '../utils/platform';
import {
  buildFallbackManifest,
  CURRENT_APP_VERSION,
  fetchLatestManifest,
  formatBytes,
  VersionManifest,
} from '../utils/appUpdater';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useOverlayBackHandler } from '../utils/backNavigation';

interface DownloadCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface DownloadOptionItem {
  key: RecommendedPlatformKey;
  title: string;
  subtitle: string;
  badgeText: string;
  icon: React.ComponentType<{ className?: string }>;
  primaryLabel: string;
  primaryUrl?: string;
  secondaryLabel?: string;
  secondaryUrl?: string;
  sizeLabel?: string;
  isPWA?: boolean;
}

export default function DownloadCenterModal({ isOpen, onClose }: DownloadCenterModalProps) {
  const [manifest, setManifest] = useState<VersionManifest>(() => buildFallbackManifest());
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [pwaNotice, setPwaNotice] = useState<string | null>(null);
  const env = useMemo(() => detectPlatformEnvironment(), [isOpen]);
  const { canPromptInstall, isIOS, isStandalone, promptInstall } = usePWAInstall();

  useOverlayBackHandler(isOpen, onClose, { closeOnEscape: true });

  const syncFromGitHub = React.useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const data = await fetchLatestManifest({ allowFallback: false });
      setManifest(data);
    } catch (err: any) {
      setFetchError(err?.message || '由于网络原因，暂无法从 GitHub 获取最新版本信息，当前显示默认下载入口。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setPwaNotice(null);
    void syncFromGitHub();
  }, [isOpen, syncFromGitHub]);

  const handlePwaAction = async () => {
    if (isStandalone) {
      setPwaNotice('您当前已运行在独立安装的 PWA 桌面/主屏幕应用中。');
      return;
    }
    if (canPromptInstall) {
      const outcome = await promptInstall();
      if (outcome === 'accepted') {
        setPwaNotice('已发起桌面/主屏幕安装，请按浏览器提示完成确认。');
      } else {
        setPwaNotice('您已取消本次安装，随时可点击“立即安装 PWA”再次安装。');
      }
      return;
    }
    if (isIOS) {
      setPwaNotice('iOS Safari 请点击底部/顶部“分享”按钮，选择「添加到主屏幕」即可独立运行。');
      return;
    }
    setPwaNotice('请点击浏览器地址栏右侧的“安装应用”图标，或在浏览器菜单中选择「安装 欲衡阁」。');
  };

  const options: DownloadOptionItem[] = useMemo(() => {
    const list: DownloadOptionItem[] = [
      {
        key: 'android',
        title: 'Android 客户端 (.apk)',
        subtitle: 'Capacitor 原生封装 · 支持离线缓存、沉浸阅读与独立图标',
        badgeText: 'APK',
        icon: Smartphone,
        primaryLabel: '下载正式签名版 APK',
        primaryUrl: manifest.platforms.android.downloadUrl,
        secondaryLabel: 'Debug 测试版',
        secondaryUrl: manifest.platforms.android.debugDownloadUrl,
        sizeLabel: formatBytes(manifest.platforms.android.sizeBytes),
      },
      {
        key: 'windows',
        title: 'Windows 桌面客户端 (.exe)',
        subtitle: '支持 Windows 10/11 (x64) · 提供标准安装版与免安装便携版',
        badgeText: 'Windows',
        icon: Monitor,
        primaryLabel: '下载 Windows 安装包 (.exe)',
        primaryUrl: manifest.platforms.windows.downloadUrl,
        secondaryLabel: '便携免安装版 (.exe)',
        secondaryUrl: manifest.platforms.windows.portableDownloadUrl,
        sizeLabel: formatBytes(manifest.platforms.windows.sizeBytes),
      },
      {
        key: 'linuxAppImage',
        title: 'Linux 桌面客户端 (.AppImage / .deb)',
        subtitle: '兼容 Ubuntu / Debian / Arch / Fedora · 开箱即用免配置',
        badgeText: 'Linux',
        icon: Terminal,
        primaryLabel: '下载 AppImage 通用包',
        primaryUrl: manifest.platforms.linuxAppImage.downloadUrl,
        secondaryLabel: '下载 .deb (Ubuntu/Debian)',
        secondaryUrl: manifest.platforms.linuxDeb.downloadUrl,
        sizeLabel: formatBytes(manifest.platforms.linuxAppImage.sizeBytes),
      },
      {
        key: 'pwa',
        title: 'PWA 轻量安装版 (免下载安装包)',
        subtitle: isIOS
          ? 'Safari 分享 -> 添加到主屏幕，获得全屏原生阅读体验'
          : '支持桌面与移动端一键安装至主屏幕，自动无感热更新',
        badgeText: 'PWA',
        icon: Globe,
        primaryLabel: canPromptInstall ? '一键安装 PWA 到设备' : isIOS ? '查看 iOS 安装指引' : '查看 PWA 安装方式',
        isPWA: true,
      },
    ];

    const preferredIdx = list.findIndex((item) => item.key === env.recommendedKey);
    if (preferredIdx > 0) {
      const [preferred] = list.splice(preferredIdx, 1);
      list.unshift(preferred);
    }
    return list;
  }, [manifest, env.recommendedKey, canPromptInstall, isIOS]);

  const recommendedOption = options[0];
  const otherOptions = options.slice(1);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 16 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-t-3xl sm:rounded-3xl max-w-2xl w-full max-h-[90dvh] overflow-hidden border border-gray-100 shadow-2xl flex flex-col text-left pb-safe"
          >
            {/* Header */}
            <div className="px-6 py-5 border-b border-gray-100 flex items-center justify-between bg-[#fafafa]/80">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shadow-indigo-600/20">
                  <Download className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-display font-bold text-gray-900 text-base">下载《欲衡阁》多端客户端</h3>
                    <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-100">
                      v{manifest.version || CURRENT_APP_VERSION}
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 mt-0.5">
                    已为您智能识别当前系统环境，并置顶最匹配的安装包
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-xl text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors cursor-pointer"
                aria-label="关闭下载窗口"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-6 overflow-y-auto space-y-5">
              {loading && (
                <div className="flex items-center gap-2 text-xs text-indigo-600 font-semibold bg-indigo-50/50 px-3.5 py-2 rounded-xl border border-indigo-100">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>正在从 GitHub Releases 同步最新版本与多端下载资源...</span>
                </div>
              )}

              {!loading && fetchError && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-800 bg-amber-50/80 px-3.5 py-2.5 rounded-xl border border-amber-200/80">
                  <div className="flex items-start gap-2">
                    <WifiOff className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">{fetchError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void syncFromGitHub()}
                    className="inline-flex items-center gap-1 self-end sm:self-center shrink-0 px-3 py-1.5 rounded-lg bg-white hover:bg-amber-100/70 text-amber-900 border border-amber-200 font-bold text-[11px] transition-colors cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>重新检测</span>
                  </button>
                </div>
              )}

              {/* Recommended Highlighted Card */}
              {recommendedOption && (
                <div className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/45 p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="h-11 w-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-indigo-600/20">
                        <recommendedOption.icon className="h-5 w-5" />
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-600 text-white text-[10px] font-bold">
                            <Sparkles className="h-3 w-3" />
                            为当前设备推荐
                          </span>
                          <span className="font-mono text-[10px] font-bold text-indigo-700 bg-white px-2 py-0.5 rounded-lg border border-indigo-100">
                            {recommendedOption.badgeText}
                          </span>
                          {recommendedOption.sizeLabel && (
                            <span className="font-mono text-[10px] text-gray-500">
                              {recommendedOption.sizeLabel}
                            </span>
                          )}
                        </div>
                        <h4 className="font-display font-bold text-gray-900 text-sm mt-1.5">
                          {recommendedOption.title}
                        </h4>
                        <p className="text-xs text-gray-600 mt-0.5 leading-relaxed">
                          {recommendedOption.subtitle}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {recommendedOption.isPWA ? (
                      <button
                        type="button"
                        onClick={handlePwaAction}
                        className="flex-1 min-w-[200px] py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition-all shadow-sm shadow-indigo-600/15 cursor-pointer"
                      >
                        {isIOS ? <Share className="h-4 w-4" /> : <Download className="h-4 w-4" />}
                        <span>{recommendedOption.primaryLabel}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openDownloadUrl(recommendedOption.primaryUrl || manifest.latestReleaseUrl)}
                        className="flex-1 min-w-[200px] py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition-all shadow-sm shadow-indigo-600/15 cursor-pointer"
                      >
                        <Download className="h-4 w-4" />
                        <span>{recommendedOption.primaryLabel}</span>
                      </button>
                    )}

                    {recommendedOption.secondaryUrl && recommendedOption.secondaryLabel && (
                      <button
                        type="button"
                        onClick={() => openDownloadUrl(recommendedOption.secondaryUrl!)}
                        className="py-2.5 px-4 rounded-xl bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-bold transition-all cursor-pointer"
                      >
                        {recommendedOption.secondaryLabel}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {pwaNotice && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-100 px-4 py-3 text-xs text-emerald-800 font-medium flex items-start gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{pwaNotice}</span>
                </div>
              )}

              {/* Other Platforms */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h5 className="text-xs font-bold text-gray-500">其他平台客户端下载</h5>
                  <span className="text-[11px] text-gray-400">可按需切换下载其他系统版本</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {otherOptions.map((item) => {
                    const ItemIcon = item.icon;
                    return (
                      <div
                        key={item.key}
                        className="rounded-2xl border border-gray-100 bg-gray-50/50 hover:bg-white hover:border-gray-200 transition-all p-4 flex flex-col justify-between gap-3"
                      >
                        <div className="flex items-start gap-3">
                          <div className="h-9 w-9 rounded-xl bg-white border border-gray-100 text-gray-700 flex items-center justify-center shrink-0">
                            <ItemIcon className="h-4.5 w-4.5" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <h6 className="text-xs font-bold text-gray-900 truncate">{item.title}</h6>
                            </div>
                            <p className="text-[11px] text-gray-500 mt-0.5 leading-relaxed">
                              {item.subtitle}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2 pt-1">
                          {item.isPWA ? (
                            <button
                              type="button"
                              onClick={handlePwaAction}
                              className="w-full py-2 px-3 rounded-xl bg-white hover:bg-indigo-50 text-indigo-700 border border-gray-200 hover:border-indigo-200 text-xs font-bold transition-all cursor-pointer"
                            >
                              {item.primaryLabel}
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => openDownloadUrl(item.primaryUrl || manifest.latestReleaseUrl)}
                                className="flex-1 py-2 px-3 rounded-xl bg-white hover:bg-indigo-50 text-gray-800 hover:text-indigo-700 border border-gray-200 hover:border-indigo-200 text-[11px] font-bold transition-all cursor-pointer"
                              >
                                {item.primaryLabel}
                              </button>
                              {item.secondaryUrl && item.secondaryLabel && (
                                <button
                                  type="button"
                                  onClick={() => openDownloadUrl(item.secondaryUrl!)}
                                  className="py-2 px-2.5 rounded-xl bg-white hover:bg-gray-100 text-gray-600 border border-gray-200 text-[11px] font-semibold transition-all cursor-pointer"
                                >
                                  {item.secondaryLabel}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Restrained Cross-Platform Install Notes */}
              <div className="rounded-2xl border border-gray-100 bg-gray-50/75 p-4 space-y-2">
                <h5 className="text-xs font-bold text-gray-700">各端安装与系统提示说明</h5>
                <ul className="space-y-1.5 text-[11px] text-gray-600 leading-relaxed">
                  <li>
                    <span className="font-semibold text-gray-800">Windows (.exe)：</span>
                    未配置商业代码签名，首次运行若出现 Windows SmartScreen 安全提示，选择「更多信息」→「仍要运行」即可。
                  </li>
                  <li>
                    <span className="font-semibold text-gray-800">Linux (.AppImage / .deb)：</span>
                    AppImage 需先执行 <code className="font-mono bg-gray-200/70 px-1 rounded">chmod +x</code> 赋权；Ubuntu 22.04+ 若无法启动需安装 <code className="font-mono bg-gray-200/70 px-1 rounded">libfuse2</code>，或直接改用 <code className="font-mono bg-gray-200/70 px-1 rounded">.deb</code> 安装包。
                  </li>
                  <li>
                    <span className="font-semibold text-gray-800">Android (.apk)：</span>
                    点击后将跳转系统浏览器下载安装包，下载完成按系统提示允许「安装未知应用」即可安装（当前为下载安装模式，非静默更新）。
                  </li>
                </ul>
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-gray-100 bg-zinc-50/60 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-gray-500">
              <span>所有官方安装包均由 GitHub Actions 自动签名构建并发布</span>
              <button
                type="button"
                onClick={() => openDownloadUrl(manifest.releasePageUrl || manifest.latestReleaseUrl)}
                className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-700 font-bold cursor-pointer"
              >
                <span>前往 GitHub Releases 仓库页</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
