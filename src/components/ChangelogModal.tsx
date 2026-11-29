import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  X,
  History,
  Sparkles,
  RefreshCw,
  Loader2,
  WifiOff,
  CheckCircle2,
  Wrench,
  Zap,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Database,
} from 'lucide-react';
import { CURRENT_APP_VERSION, getGitHubReleasesPageUrl } from '../utils/appUpdater';
import { openExternalUrl } from '../utils/platform';
import {
  ChangelogBatchEntry,
  ChangelogSourceMode,
  loadChangelogHistory,
} from '../utils/changelogService';

interface ChangelogModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const MODE_LABELS: Record<ChangelogSourceMode, { text: string; className: string }> = {
  ai: {
    text: 'AI 智能润色',
    className: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  cache: {
    text: '本地缓存',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  fallback: {
    text: '离线/降级模式：原始更新记录',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
};

function formatDateLabel(raw: string): string {
  if (!raw) return '';
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return raw.slice(0, 10);
  return dt.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

export default function ChangelogModal({ isOpen, onClose }: ChangelogModalProps) {
  const [entries, setEntries] = useState<ChangelogBatchEntry[]>([]);
  const [overallMode, setOverallMode] = useState<ChangelogSourceMode>('fallback');
  const [modelUsed, setModelUsed] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedRawIds, setExpandedRawIds] = useState<Record<string, boolean>>({});

  const fetchHistory = React.useCallback(async (forceRefreshAi = false) => {
    setLoading(true);
    setError(null);
    try {
      const result = await loadChangelogHistory({ forceRefreshAi });
      setEntries(result.entries);
      setOverallMode(result.overallMode);
      setModelUsed(result.modelUsed);
      setNotice(result.notice);
    } catch (err: any) {
      setError(err?.message || '拉取历史更新失败，请检查网络连接后重试。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void fetchHistory(false);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, fetchHistory, onClose]);

  const toggleRaw = (batchId: string) => {
    setExpandedRawIds((prev) => ({ ...prev, [batchId]: !prev[batchId] }));
  };

  const overallBadge = MODE_LABELS[overallMode];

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
            <div className="px-5 sm:px-6 py-4 sm:py-5 border-b border-gray-100 flex items-center justify-between gap-3 bg-[#fafafa]/85">
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-10 w-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-indigo-600/20">
                  <History className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display font-bold text-gray-900 text-base">历史更新日志</h3>
                    <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-lg bg-gray-100 text-gray-700 border border-gray-200">
                      v{CURRENT_APP_VERSION}
                    </span>
                    {entries.length > 0 && (
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border ${overallBadge.className}`}
                      >
                        {overallBadge.text}
                        {overallMode === 'ai' && modelUsed ? ` · ${modelUsed}` : ''}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 mt-0.5 truncate">
                    基于真实 GitHub Releases 与提交记录整理生成
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void fetchHistory(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:border-indigo-300 hover:text-indigo-600 text-gray-600 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                  title="重新从 GitHub 拉取并刷新 AI 总结"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">刷新记录</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="p-2 rounded-xl text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors cursor-pointer"
                  aria-label="关闭历史更新弹窗"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="p-5 sm:p-6 overflow-y-auto space-y-4 flex-1">
              {loading && (
                <div className="flex items-center gap-2.5 text-xs text-indigo-700 font-semibold bg-indigo-50/70 px-4 py-3 rounded-2xl border border-indigo-100">
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                  <span>正在拉取真实版本记录并智能转换为中文更新说明...</span>
                </div>
              )}

              {!loading && notice && (
                <div className="flex items-start gap-2.5 text-xs text-amber-800 bg-amber-50/80 px-4 py-3 rounded-2xl border border-amber-200/80">
                  <WifiOff className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{notice}</span>
                </div>
              )}

              {!loading && error && entries.length === 0 && (
                <div className="rounded-2xl border border-rose-100 bg-rose-50/60 p-6 text-center space-y-3">
                  <WifiOff className="h-7 w-7 text-rose-500 mx-auto" />
                  <p className="text-xs font-semibold text-rose-800 leading-relaxed">{error}</p>
                  <button
                    type="button"
                    onClick={() => void fetchHistory(false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>重新获取</span>
                  </button>
                </div>
              )}

              {!loading && !error && entries.length === 0 && (
                <div className="py-10 text-center text-xs text-gray-500">
                  当前仓库尚未检测到可展示的历史版本或提交记录。
                </div>
              )}

              {entries.map((entry) => {
                const entryBadge = MODE_LABELS[entry.mode];
                const isRawOpen = Boolean(expandedRawIds[entry.batchId]);
                const hasSections =
                  entry.features.length > 0 ||
                  entry.improvements.length > 0 ||
                  entry.fixes.length > 0;

                return (
                  <div
                    key={entry.batchId}
                    className="rounded-2xl border border-gray-150 bg-gray-50/40 p-4 sm:p-5 space-y-3.5"
                  >
                    {/* Version Header */}
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-gray-900">
                            {entry.version}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg border ${entryBadge.className}`}
                          >
                            {entry.mode === 'ai' ? (
                              <Sparkles className="h-2.5 w-2.5" />
                            ) : entry.mode === 'cache' ? (
                              <Database className="h-2.5 w-2.5" />
                            ) : (
                              <WifiOff className="h-2.5 w-2.5" />
                            )}
                            <span>{entryBadge.text}</span>
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-gray-700 leading-relaxed">
                          {entry.summary}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 text-[11px] text-gray-400 font-mono">
                        {entry.date && <span>{formatDateLabel(entry.date)}</span>}
                        {entry.releaseUrl && (
                          <button
                            type="button"
                            onClick={() => void openExternalUrl(entry.releaseUrl!)}
                            className="inline-flex items-center gap-0.5 text-indigo-600 hover:underline font-sans font-semibold cursor-pointer"
                            title="在 GitHub 查看原始发布记录"
                          >
                            <span>详情</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Categorized Changelog Sections */}
                    {hasSections && (
                      <div className="space-y-2.5 pt-1">
                        {entry.features.length > 0 && (
                          <div className="bg-white rounded-xl border border-emerald-100/80 p-3 space-y-1.5">
                            <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>新功能</span>
                            </div>
                            <ul className="space-y-1 text-xs text-gray-700 list-disc list-inside leading-relaxed">
                              {entry.features.map((item, i) => (
                                <li key={i}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {entry.improvements.length > 0 && (
                          <div className="bg-white rounded-xl border border-indigo-100/80 p-3 space-y-1.5">
                            <div className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-700">
                              <Zap className="h-3.5 w-3.5" />
                              <span>体验优化</span>
                            </div>
                            <ul className="space-y-1 text-xs text-gray-700 list-disc list-inside leading-relaxed">
                              {entry.improvements.map((item, i) => (
                                <li key={i}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {entry.fixes.length > 0 && (
                          <div className="bg-white rounded-xl border border-amber-100/80 p-3 space-y-1.5">
                            <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-700">
                              <Wrench className="h-3.5 w-3.5" />
                              <span>问题修复</span>
                            </div>
                            <ul className="space-y-1 text-xs text-gray-700 list-disc list-inside leading-relaxed">
                              {entry.fixes.map((item, i) => (
                                <li key={i}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Collapsible Raw Records */}
                    {(entry.commits.length > 0 || entry.rawReleaseNotes) && (
                      <div className="pt-1 border-t border-gray-200/70">
                        <button
                          type="button"
                          onClick={() => toggleRaw(entry.batchId)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-500 hover:text-gray-800 cursor-pointer"
                        >
                          {isRawOpen ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {isRawOpen
                              ? '收起原始 GitHub 记录'
                              : `查看原始 GitHub 记录（${entry.commits.length} 条提交）`}
                          </span>
                        </button>

                        {isRawOpen && (
                          <div className="mt-2.5 space-y-2 rounded-xl bg-white border border-gray-150 p-3 text-[11px] text-gray-600">
                            {entry.rawReleaseNotes && (
                              <pre className="whitespace-pre-wrap break-words font-sans text-[11px] text-gray-600 bg-gray-50 p-2.5 rounded-lg border border-gray-100">
                                {entry.rawReleaseNotes}
                              </pre>
                            )}
                            {entry.commits.length > 0 && (
                              <ul className="space-y-1.5">
                                {entry.commits.map((c) => (
                                  <li key={c.sha} className="flex items-start gap-2">
                                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 shrink-0">
                                      {c.sha}
                                    </span>
                                    <span className="leading-relaxed break-words">
                                      {c.message.split('\n')[0]}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Footer */}
            <div className="px-5 sm:px-6 py-3.5 border-t border-gray-100 bg-zinc-50/70 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-gray-500">
              <span>已润色版本将自动缓存在本地，避免重复调用</span>
              <button
                type="button"
                onClick={() => void openExternalUrl(getGitHubReleasesPageUrl())}
                className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-700 font-bold cursor-pointer"
              >
                <span>在 GitHub Releases 查看全部发布</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
