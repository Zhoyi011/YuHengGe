import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CloudUpload,
  Database,
  ExternalLink,
  FolderOpen,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  SkipForward,
  Square,
  TestTube2,
  Trash2,
} from 'lucide-react';
import { getCloudinaryConfig } from '../utils/cloudinary';
import {
  MIGRATION_TABLE_TARGETS,
  MigrationLogEntry,
  MigrationRunProgress,
  MigrationScanResult,
  MigrationTableName,
  runBase64Migration,
  scanPendingBase64Records,
  TableScanSummary,
} from '../utils/base64Migration';
import { showAppToast } from '../utils/toast';

export default function Base64MigrationPanel() {
  const cloudinaryConfig = useMemo(() => getCloudinaryConfig(), []);

  const [selectedTables, setSelectedTables] = useState<MigrationTableName[]>(() =>
    MIGRATION_TABLE_TARGETS.map((t) => t.table)
  );
  const [isScanning, setIsScanning] = useState(false);
  const [scanResult, setScanResult] = useState<MigrationScanResult | null>(null);
  const [liveTableSummaries, setLiveTableSummaries] = useState<
    Partial<Record<MigrationTableName, TableScanSummary>>
  >({});

  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<MigrationRunProgress>({
    phase: 'idle',
    mode: 'all',
    totalPendingImages: 0,
    processedImages: 0,
    succeededImages: 0,
    skippedImages: 0,
    failedImages: 0,
    updatedRows: 0,
  });
  const [logs, setLogs] = useState<MigrationLogEntry[]>([]);
  const [logFilter, setLogFilter] = useState<'all' | 'success' | 'issues'>('all');

  const abortControllerRef = useRef<AbortController | null>(null);

  const toggleTableSelection = (table: MigrationTableName) => {
    if (isScanning || isRunning) return;
    setSelectedTables((prev) =>
      prev.includes(table) ? prev.filter((item) => item !== table) : [...prev, table]
    );
  };

  const handleSelectAllTables = () => {
    if (isScanning || isRunning) return;
    if (selectedTables.length === MIGRATION_TABLE_TARGETS.length) {
      setSelectedTables([]);
    } else {
      setSelectedTables(MIGRATION_TABLE_TARGETS.map((t) => t.table));
    }
  };

  const handleScan = async (): Promise<MigrationScanResult | null> => {
    if (isScanning || isRunning) return null;
    if (selectedTables.length === 0) {
      showAppToast('请至少选择一个需要扫描的数据表', 'warning');
      return null;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsScanning(true);
    setLiveTableSummaries({});

    try {
      const result = await scanPendingBase64Records({
        tables: selectedTables,
        signal: controller.signal,
        onTableScanned: (summary) => {
          setLiveTableSummaries((prev) => ({
            ...prev,
            [summary.table]: summary,
          }));
        },
      });
      setScanResult(result);
      setProgress((prev) => ({
        ...prev,
        totalPendingImages: result.totalPendingImages,
      }));
      if (result.totalPendingImages === 0) {
        showAppToast('扫描完成，未发现需要迁移的 Base64 历史图片', 'success');
      } else {
        showAppToast(
          `扫描完成：共发现 ${result.totalPendingRecords} 条记录（${result.totalPendingImages} 张 Base64 图片）待迁移`,
          'info'
        );
      }
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showAppToast(`扫描失败：${msg}`, 'error');
      return null;
    } finally {
      setIsScanning(false);
      abortControllerRef.current = null;
    }
  };

  const handleStartMigration = async (mode: 'single' | 'all') => {
    if (isScanning || isRunning) return;
    if (selectedTables.length === 0) {
      showAppToast('请至少选择一个需要迁移的数据表', 'warning');
      return;
    }

    let currentScan = scanResult;
    if (!currentScan) {
      currentScan = await handleScan();
      if (!currentScan) return;
    }

    if (currentScan.totalPendingImages === 0) {
      showAppToast('当前所选表中没有待迁移的 data:image/ 图片', 'info');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsRunning(true);
    setLogs([]);

    const initialTotal = mode === 'single' ? 1 : currentScan.totalPendingImages;
    setProgress({
      phase: 'running',
      mode,
      totalPendingImages: initialTotal,
      processedImages: 0,
      succeededImages: 0,
      skippedImages: 0,
      failedImages: 0,
      updatedRows: 0,
    });

    try {
      const { progress: finalProgress } = await runBase64Migration({
        mode,
        tables: selectedTables,
        initialTotalPendingImages: initialTotal,
        signal: controller.signal,
        onProgress: (nextProgress) => {
          setProgress(nextProgress);
        },
        onLog: (entry) => {
          setLogs((prev) => [entry, ...prev]);
        },
      });

      if (finalProgress.phase === 'stopped') {
        showAppToast(
          `已手动停止迁移：成功 ${finalProgress.succeededImages} 张，跳过/失败 ${finalProgress.skippedImages + finalProgress.failedImages} 张`,
          'warning'
        );
      } else if (mode === 'single') {
        showAppToast(
          `单条试跑完成：成功 ${finalProgress.succeededImages} 张，跳过 ${finalProgress.skippedImages} 张，失败 ${finalProgress.failedImages} 张`,
          finalProgress.failedImages > 0 ? 'warning' : 'success'
        );
      } else {
        showAppToast(
          `全量迁移完成：成功 ${finalProgress.succeededImages} 张，跳过 ${finalProgress.skippedImages} 张，失败 ${finalProgress.failedImages} 张`,
          finalProgress.failedImages > 0 ? 'warning' : 'success'
        );
      }

      // Refresh scan counts automatically after writing changes
      setIsRunning(false);
      const refreshed = await scanPendingBase64Records({
        tables: selectedTables,
        onTableScanned: (summary) => {
          setLiveTableSummaries((prev) => ({
            ...prev,
            [summary.table]: summary,
          }));
        },
      });
      setScanResult(refreshed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showAppToast(`迁移中断：${msg}`, 'error');
    } finally {
      setIsRunning(false);
      abortControllerRef.current = null;
    }
  };

  const handleStop = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  };

  const filteredLogs = useMemo(() => {
    if (logFilter === 'success') {
      return logs.filter((l) => l.status === 'success');
    }
    if (logFilter === 'issues') {
      return logs.filter((l) => l.status !== 'success');
    }
    return logs;
  }, [logs, logFilter]);

  const progressPercent = useMemo(() => {
    if (!progress.totalPendingImages || progress.totalPendingImages <= 0) return 0;
    return Math.min(
      100,
      Math.round((progress.processedImages / progress.totalPendingImages) * 100)
    );
  }, [progress.processedImages, progress.totalPendingImages]);

  const issueCount = progress.skippedImages + progress.failedImages;

  return (
    <div className="space-y-6 text-left">
      {/* Header & Cloudinary Configuration Summary */}
      <div className="bg-white border border-gray-100 rounded-2xl shadow-sm p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-indigo-50 text-indigo-600">
                <CloudUpload className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-display font-bold text-gray-900 text-base sm:text-lg">
                  历史 Base64 图片迁移工具（一次性）
                </h3>
                <p className="text-xs text-gray-500">
                  分页扫描 Supabase 中以{' '}
                  <code className="px-1.5 py-0.5 bg-gray-100 rounded text-gray-700 font-mono">
                    data:image/
                  </code>{' '}
                  开头的历史图片，直传 Cloudinary 后回写{' '}
                  <code className="px-1.5 py-0.5 bg-gray-100 rounded text-gray-700 font-mono">
                    secure_url
                  </code>
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleScan()}
              disabled={isScanning || isRunning}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-gray-200 hover:border-indigo-300 hover:text-indigo-600 text-gray-700 text-xs font-semibold transition-colors shadow-2xs disabled:opacity-50 cursor-pointer"
            >
              {isScanning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {isScanning ? '正在扫描表数据...' : '扫描待迁移记录'}
            </button>

            <button
              type="button"
              onClick={() => void handleStartMigration('single')}
              disabled={isScanning || isRunning || !cloudinaryConfig.isConfigured}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-800 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
            >
              <TestTube2 className="h-3.5 w-3.5" />
              试跑单条迁移
            </button>

            {isRunning ? (
              <button
                type="button"
                onClick={handleStop}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors shadow-sm cursor-pointer"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                停止执行
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleStartMigration('all')}
                disabled={isScanning || !cloudinaryConfig.isConfigured}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors shadow-sm disabled:opacity-50 cursor-pointer"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                开始全量迁移
              </button>
            )}
          </div>
        </div>

        {/* Config & Safety Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-gray-100">
          <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-100 space-y-1">
            <div className="text-[11px] font-bold text-gray-500 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Cloudinary Unsigned 直传配置
            </div>
            <div className="text-xs text-gray-800 font-mono">
              Cloud: <span className="font-semibold">{cloudinaryConfig.cloudName}</span>
            </div>
            <div className="text-xs text-gray-800 font-mono">
              Preset: <span className="font-semibold">{cloudinaryConfig.uploadPreset}</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-100 space-y-1">
            <div className="text-[11px] font-bold text-gray-500 flex items-center gap-1.5">
              <FolderOpen className="h-3.5 w-3.5 text-indigo-600" />
              语义化 Folder 自动分类
            </div>
            <div className="text-[11px] text-gray-700 leading-relaxed">
              头像 → <code className="font-mono text-indigo-700">yuhengge/avatars</code>
              <br />
              封面 → <code className="font-mono text-indigo-700">yuhengge/covers</code>
              <br />
              文章配图/正文 → <code className="font-mono text-indigo-700">yuhengge/posts</code>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-100 space-y-1">
            <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1.5">
              <Database className="h-3.5 w-3.5 text-emerald-600" />
              安全回写与容错机制
            </div>
            <p className="text-[11px] text-emerald-800/90 leading-relaxed">
              仅筛选 <code className="font-mono">data:image/</code> 数据；已是{' '}
              <code className="font-mono">https://</code> 或默认头像的记录绝不触碰；遇损坏
              Base64 自动记录原因并跳过继续。
            </p>
          </div>
        </div>
      </div>

      {/* Live Progress Counters */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-gray-100 rounded-2xl p-4 shadow-2xs">
          <div className="text-[11px] font-bold text-gray-400">待迁移图片总数</div>
          <div className="mt-1.5 text-2xl font-bold font-display text-gray-900">
            {scanResult ? scanResult.totalPendingImages : progress.totalPendingImages}
          </div>
          <div className="mt-1 text-[11px] text-gray-500">
            {scanResult
              ? `涉及 ${scanResult.totalPendingRecords} 条数据库记录`
              : '点击「扫描待迁移记录」获取实时统计'}
          </div>
        </div>

        <div className="bg-white border border-gray-100 rounded-2xl p-4 shadow-2xs">
          <div className="text-[11px] font-bold text-emerald-600">成功迁移并回写</div>
          <div className="mt-1.5 text-2xl font-bold font-display text-emerald-700">
            {progress.succeededImages}
          </div>
          <div className="mt-1 text-[11px] text-gray-500">
            已更新 {progress.updatedRows} 条数据库行
          </div>
        </div>

        <div className="bg-white border border-gray-100 rounded-2xl p-4 shadow-2xs">
          <div className="text-[11px] font-bold text-amber-600">损坏或格式跳过</div>
          <div className="mt-1.5 text-2xl font-bold font-display text-amber-700">
            {progress.skippedImages}
          </div>
          <div className="mt-1 text-[11px] text-gray-500">原字段保持不变，未中断任务</div>
        </div>

        <div className="bg-white border border-gray-100 rounded-2xl p-4 shadow-2xs">
          <div className="text-[11px] font-bold text-rose-600">上传或回写失败</div>
          <div className="mt-1.5 text-2xl font-bold font-display text-rose-700">
            {progress.failedImages}
          </div>
          <div className="mt-1 text-[11px] text-gray-500">可在下方日志查看具体错误原因</div>
        </div>
      </div>

      {/* Active Progress Bar */}
      {(isRunning || progress.processedImages > 0) && (
        <div className="bg-white border border-gray-100 rounded-2xl p-5 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-gray-800">
              {isRunning ? (
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
              ) : progress.phase === 'stopped' ? (
                <AlertCircle className="h-4 w-4 text-amber-600" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              )}
              <span>
                {isRunning
                  ? `正在串行迁移（${progress.mode === 'single' ? '单条试跑' : '全量执行'}）：${progress.currentTable || '-'} / ${progress.currentRecordLabel || '-'}`
                  : progress.phase === 'stopped'
                    ? '迁移已停止'
                    : '迁移批次执行结束'}
              </span>
            </div>
            <div className="font-mono text-gray-500">
              {progress.processedImages} / {progress.totalPendingImages || progress.processedImages}（
              {progressPercent}%）
            </div>
          </div>

          <div className="w-full h-2.5 bg-gray-100 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-300 rounded-full ${
                progress.failedImages > 0
                  ? 'bg-amber-500'
                  : progress.phase === 'completed'
                    ? 'bg-emerald-500'
                    : 'bg-indigo-600'
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      )}

      {/* Table Scan Breakdown & Target Selection */}
      <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-gray-100 flex items-center justify-between gap-3">
          <div>
            <h4 className="font-display font-semibold text-gray-900 text-sm">
              扫描范围与各表待迁移统计
            </h4>
            <p className="text-xs text-gray-400 mt-0.5">
              可勾选指定表进行试跑或全量迁移；支持分页游标读取，避免单次拉取过大 Base64 负载。
            </p>
          </div>
          <button
            type="button"
            onClick={handleSelectAllTables}
            disabled={isScanning || isRunning}
            className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 disabled:opacity-50 cursor-pointer shrink-0"
          >
            {selectedTables.length === MIGRATION_TABLE_TARGETS.length ? '取消全选' : '全选所有表'}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-gray-50/75 border-b border-gray-100 text-gray-500 font-bold">
                <th className="py-3 px-4 w-10">选定</th>
                <th className="py-3 px-4">数据表与语义说明</th>
                <th className="py-3 px-4">目标 Cloudinary Folder</th>
                <th className="py-3 px-4 text-right">待迁移记录</th>
                <th className="py-3 px-4 text-right">待迁移图片</th>
                <th className="py-3 px-4">扫描状态</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {MIGRATION_TABLE_TARGETS.map((target) => {
                const summary =
                  scanResult?.tables.find((t) => t.table === target.table) ||
                  liveTableSummaries[target.table];
                const checked = selectedTables.includes(target.table);

                return (
                  <tr
                    key={target.table}
                    className={`hover:bg-gray-50/60 transition-colors ${!checked ? 'opacity-55' : ''}`}
                  >
                    <td className="py-3 px-4">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isScanning || isRunning}
                        onChange={() => toggleTableSelection(target.table)}
                        className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-gray-900">{target.label}</div>
                      <div className="text-[11px] text-gray-400 font-mono">
                        字段：{target.columns.join(', ')}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-indigo-700">
                      {target.folderHint}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-gray-800">
                      {summary ? summary.pendingRecords : '-'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold">
                      {summary ? (
                        <span
                          className={
                            summary.pendingImages > 0 ? 'text-amber-700' : 'text-emerald-700'
                          }
                        >
                          {summary.pendingImages}
                        </span>
                      ) : (
                        <span className="text-gray-400">-</span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      {summary ? (
                        summary.warning ? (
                          <span className="text-rose-600 font-medium">{summary.warning}</span>
                        ) : summary.pendingImages === 0 ? (
                          <span className="text-emerald-600 font-medium">已全部为安全链接</span>
                        ) : (
                          <span className="text-amber-700 font-medium">
                            待迁移 {summary.pendingImages} 项
                          </span>
                        )
                      ) : (
                        <span className="text-gray-400">尚未扫描</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Live Execution Log List */}
      <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h4 className="font-display font-semibold text-gray-900 text-sm">
              迁移明细日志（{logs.length} 条）
            </h4>
            <p className="text-xs text-gray-400 mt-0.5">
              实时记录每条图片的上传 Folder、回写链接或跳过/失败原因。
            </p>
          </div>
          <div className="inline-flex bg-gray-100 p-1 rounded-xl text-xs gap-1 self-start">
            <button
              type="button"
              onClick={() => setLogFilter('all')}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                logFilter === 'all' ? 'bg-white text-indigo-600 shadow-2xs' : 'text-gray-500'
              }`}
            >
              全部 ({logs.length})
            </button>
            <button
              type="button"
              onClick={() => setLogFilter('success')}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                logFilter === 'success' ? 'bg-white text-emerald-600 shadow-2xs' : 'text-gray-500'
              }`}
            >
              成功 ({logs.filter((l) => l.status === 'success').length})
            </button>
            <button
              type="button"
              onClick={() => setLogFilter('issues')}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                logFilter === 'issues' ? 'bg-white text-rose-600 shadow-2xs' : 'text-gray-500'
              }`}
            >
              跳过/失败 ({issueCount})
            </button>
          </div>
        </div>

        <div className="max-h-96 overflow-y-auto divide-y divide-gray-100">
          {filteredLogs.length === 0 ? (
            <div className="py-12 text-center text-xs text-gray-400">
              {logs.length === 0
                ? '暂无迁移执行日志，可先点击「扫描待迁移记录」或「试跑单条迁移」。'
                : '当前筛选分类下暂无日志记录。'}
            </div>
          ) : (
            filteredLogs.map((entry) => (
              <div
                key={entry.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs hover:bg-gray-50/50"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {entry.status === 'success' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-semibold">
                        <CheckCircle2 className="h-3 w-3" />
                        成功
                      </span>
                    ) : entry.status === 'skipped' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 font-semibold">
                        <SkipForward className="h-3 w-3" />
                        已跳过
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 font-semibold">
                        <AlertCircle className="h-3 w-3" />
                        失败
                      </span>
                    )}
                    <span className="font-mono font-semibold text-gray-800">
                      {entry.table}.{entry.column}
                    </span>
                    <span className="text-gray-500 truncate max-w-xs">
                      [{entry.recordLabel}] (ID: {entry.recordId})
                    </span>
                    <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-mono text-[11px]">
                      {entry.folder}
                    </span>
                    {entry.reusedFromCache && (
                      <span className="text-[11px] text-gray-400">复用同批次上传链接</span>
                    )}
                  </div>

                  {entry.secureUrl && (
                    <a
                      href={entry.secureUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-indigo-600 hover:underline font-mono break-all"
                    >
                      {entry.secureUrl}
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  )}

                  {entry.reason && (
                    <div className="text-[11px] text-rose-600 font-medium">{entry.reason}</div>
                  )}
                </div>

                <div className="text-[11px] text-gray-400 font-mono shrink-0">
                  {new Date(entry.timestamp).toLocaleTimeString()}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Removal Guide */}
      <div className="bg-gray-50 border border-gray-200/80 rounded-2xl p-4 flex items-start gap-3 text-xs text-gray-600">
        <Trash2 className="h-4 w-4 text-gray-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="font-semibold text-gray-800">迁移完成后一键移除说明</div>
          <p className="leading-relaxed">
            确认待迁移图片总数清零后，只需删除{' '}
            <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-gray-200">
              src/utils/base64Migration.ts
            </code>{' '}
            与{' '}
            <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-gray-200">
              src/components/Base64MigrationPanel.tsx
            </code>
            ，并移除{' '}
            <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-gray-200">
              src/components/Admin.tsx
            </code>{' '}
            中标注为 <code className="font-mono">TEMP MIGRATION ENTRY</code> 的 3 处引用即可。
          </p>
        </div>
      </div>
    </div>
  );
}
