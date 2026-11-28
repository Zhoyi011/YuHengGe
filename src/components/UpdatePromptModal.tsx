import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Sparkles, RefreshCw, Download, X, ExternalLink, ShieldAlert } from 'lucide-react';
import {
  applyWebOrPwaUpdate,
  dismissUpdateVersion,
  UpdateCheckResult,
} from '../utils/appUpdater';
import { openDownloadUrl } from '../utils/platform';

interface UpdatePromptModalProps {
  updateInfo: UpdateCheckResult | null;
  isOpen: boolean;
  onClose: () => void;
}

export default function UpdatePromptModal({
  updateInfo,
  isOpen,
  onClose,
}: UpdatePromptModalProps) {
  const [updating, setUpdating] = useState(false);

  if (!updateInfo) return null;

  const isWebOrPwa = updateInfo.runtime === 'web-browser' || updateInfo.runtime === 'pwa-standalone';
  const isLinuxDesktop = updateInfo.runtime === 'linux-desktop';

  const handlePrimaryUpdate = async () => {
    setUpdating(true);
    try {
      if (isWebOrPwa) {
        await applyWebOrPwaUpdate();
      } else {
        openDownloadUrl(updateInfo.recommendedDownloadUrl);
      }
    } finally {
      setUpdating(false);
    }
  };

  const handleDismiss = () => {
    if (updateInfo.mandatory) return;
    dismissUpdateVersion(updateInfo.latestVersion);
    onClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
          onClick={() => {
            if (!updateInfo.mandatory) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 16 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 border border-gray-100 shadow-2xl space-y-5 text-left pb-safe"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`h-11 w-11 rounded-2xl flex items-center justify-center shrink-0 ${
                    updateInfo.mandatory
                      ? 'bg-amber-50 text-amber-600 border border-amber-100'
                      : 'bg-indigo-50 text-indigo-600 border border-indigo-100'
                  }`}
                >
                  {updateInfo.mandatory ? (
                    <ShieldAlert className="h-5 w-5" />
                  ) : (
                    <Sparkles className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-display font-bold text-gray-900 text-base">
                      发现新版本 v{updateInfo.latestVersion}
                    </h3>
                    {updateInfo.mandatory && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-amber-100 text-amber-800">
                        重要更新
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 mt-0.5 font-mono">
                    当前版本 v{updateInfo.currentVersion} → 最新版 v{updateInfo.latestVersion}
                  </p>
                </div>
              </div>

              {!updateInfo.mandatory && (
                <button
                  type="button"
                  onClick={onClose}
                  className="p-1.5 rounded-xl text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors cursor-pointer"
                  aria-label="关闭更新提示"
                >
                  <X className="h-4.5 w-4.5" />
                </button>
              )}
            </div>

            {/* Release Notes */}
            <div className="rounded-2xl bg-gray-50/80 border border-gray-100 p-4 space-y-1.5">
              <span className="text-[11px] font-bold text-gray-500 block">更新内容说明</span>
              <p className="text-xs text-gray-700 leading-relaxed whitespace-pre-line max-h-44 overflow-y-auto">
                {updateInfo.manifest.releaseNotes || '包含体验优化与稳定性提升。'}
              </p>
            </div>

            {/* Platform installation notes */}
            {updateInfo.runtime === 'windows-desktop' && (
              <div className="rounded-xl bg-gray-50/90 border border-gray-100 px-3.5 py-2.5 text-[11px] text-gray-600 leading-relaxed">
                安装提示：Windows 桌面端未配置商业代码签名，首次运行新版安装包若出现 SmartScreen 提示，请选择「更多信息」→「仍要运行」。
              </div>
            )}
            {updateInfo.runtime === 'linux-desktop' && (
              <div className="rounded-xl bg-gray-50/90 border border-gray-100 px-3.5 py-2.5 text-[11px] text-gray-600 leading-relaxed">
                安装提示：使用 AppImage 需先执行 <code className="font-mono bg-gray-200/70 px-1 rounded">chmod +x</code> 赋权；Ubuntu 22.04+ 若无法启动需安装 <code className="font-mono bg-gray-200/70 px-1 rounded">libfuse2</code>，或点击下方按钮改用 <code className="font-mono bg-gray-200/70 px-1 rounded">.deb</code> 包。
              </div>
            )}
            {updateInfo.runtime === 'android-apk' && (
              <div className="rounded-xl bg-gray-50/90 border border-gray-100 px-3.5 py-2.5 text-[11px] text-gray-600 leading-relaxed">
                安装提示：点击后将跳转系统浏览器下载新版 APK，下载完成后按系统提示允许「安装未知应用」即可覆盖更新（非静默更新）。
              </div>
            )}

            {/* Actions */}
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={handlePrimaryUpdate}
                disabled={updating}
                className="w-full py-3 px-4 rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm shadow-indigo-600/20 transition-all cursor-pointer"
              >
                {isWebOrPwa ? (
                  <RefreshCw className={`h-4 w-4 ${updating ? 'animate-spin' : ''}`} />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                <span>{updating ? '正在处理更新...' : updateInfo.recommendedActionLabel}</span>
              </button>

              {isLinuxDesktop && updateInfo.manifest.platforms.linuxDeb?.downloadUrl && (
                <button
                  type="button"
                  onClick={() => openDownloadUrl(updateInfo.manifest.platforms.linuxDeb.downloadUrl)}
                  className="w-full py-2.5 px-4 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold transition-all cursor-pointer"
                >
                  改为下载 .deb 安装包 (Ubuntu / Debian)
                </button>
              )}

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => openDownloadUrl(updateInfo.manifest.releasePageUrl)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-500 hover:text-indigo-600 transition-colors cursor-pointer"
                >
                  <span>查看完整 Release 说明</span>
                  <ExternalLink className="h-3 w-3" />
                </button>

                {!updateInfo.mandatory && (
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={onClose}
                      className="text-[11px] font-semibold text-gray-400 hover:text-gray-600 cursor-pointer"
                    >
                      稍后提醒
                    </button>
                    <button
                      type="button"
                      onClick={handleDismiss}
                      className="text-[11px] font-semibold text-gray-500 hover:text-gray-800 cursor-pointer"
                    >
                      忽略此版本
                    </button>
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
