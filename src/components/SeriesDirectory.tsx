import React, { useState } from 'react';
import { Post, AppUser } from '../types';
import { BookOpen, Check, ArrowRight, ShieldAlert, Lock, AlertCircle, Sparkles } from 'lucide-react';
import { isMinorFromBirthday } from '../utils/ageCompliance';

interface SeriesDirectoryProps {
  seriesId: string;
  seriesTitle: string;
  seriesStatus?: 'ongoing' | 'completed' | 'hiatus';
  currentPostId: string;
  user: AppUser | null;
  onSelectPost: (postId: string) => void;
  chapters: Post[];
  userProgressMap: Record<string, number>;
}

export default function SeriesDirectory({
  seriesId,
  seriesTitle,
  seriesStatus = 'ongoing',
  currentPostId,
  user,
  onSelectPost,
  chapters,
  userProgressMap,
}: SeriesDirectoryProps) {
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  if (chapters.length === 0) return null;

  const isMinorLocked = isMinorFromBirthday(user?.birthday);
  const isR18FilterActive = isMinorLocked || user?.filterR18 !== false;
  const hasR18Chapters = chapters.some(ch => ch.isR18);
  const hiddenR18Count = isR18FilterActive ? chapters.filter(ch => ch.isR18).length : 0;

  // Calculate overall reading progress in this series
  const readChaptersCount = chapters.filter(ch => (userProgressMap[ch.id] || 0) >= 95).length;
  const overallPercentage = Math.round((readChaptersCount / chapters.length) * 100);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  };

  const getStatusBadge = () => {
    switch (seriesStatus) {
      case 'completed':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-200">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            已完结
          </span>
        );
      case 'hiatus':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-amber-100 text-amber-800 border border-amber-200">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
            已停更
          </span>
        );
      case 'ongoing':
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-indigo-100 text-indigo-800 border border-indigo-200">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse" />
            连载中
          </span>
        );
    }
  };

  return (
    <div className="bg-white border border-gray-150/80 rounded-2xl shadow-xs overflow-hidden text-left relative" id="series-directory-card">
      {/* Toast alert */}
      {toastMsg && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-zinc-950/90 text-white text-xs font-semibold px-4 py-2 rounded-xl shadow-xl border border-zinc-700/60 backdrop-blur flex items-center gap-2 animate-in fade-in zoom-in-95 duration-150">
          <ShieldAlert className="h-4 w-4 text-amber-400 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Series Header */}
      <div className="bg-indigo-50/40 p-4 border-b border-gray-150/70 space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-indigo-600 text-white rounded-lg shadow-3xs">
              <BookOpen className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-600 font-display">
                  连载合集专栏
                </span>
                {getStatusBadge()}
                {hasR18Chapters && (
                  <span className="px-1.5 py-0.2 rounded text-[8px] font-extrabold bg-rose-50 text-rose-600 border border-rose-200/80">
                    含 R-18 章节
                  </span>
                )}
              </div>
              <h3 className="text-sm font-bold text-gray-950 font-display">
                《{seriesTitle}》
              </h3>
            </div>
          </div>
          <span className="text-[10px] text-gray-400 font-mono font-bold">
            共 {chapters.length} 章节
          </span>
        </div>

        {/* R-18 Filter Notice Banner if active */}
        {isR18FilterActive && hiddenR18Count > 0 && (
          <div className="bg-amber-50/80 border border-amber-200/70 rounded-xl px-3 py-2 text-[11px] text-amber-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-medium">
              <ShieldAlert className="h-3.5 w-3.5 text-amber-600 shrink-0" />
              <span>
                {isMinorLocked
                  ? `已启用未成年人合规保护（未满 18 周岁自动锁定），本系列共 ${hiddenR18Count} 个 R-18 敏感章节已强制隐藏遮罩。`
                  : `已开启 R-18 过滤保护，本系列共 ${hiddenR18Count} 个敏感章节已自动为您隐藏遮罩。`}
              </span>
            </div>
          </div>
        )}

        {/* Reading Progress Summary */}
        {user && (
          <div className="bg-white border border-gray-100 rounded-xl p-2.5 flex items-center justify-between gap-3 shadow-3xs">
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-[10px] text-gray-500 font-semibold mb-1">
                <span>系列阅读进度</span>
                <span className="text-indigo-600 font-mono">{readChaptersCount} / {chapters.length} 篇 ({overallPercentage}%)</span>
              </div>
              <div className="w-full bg-gray-100 h-1.5 rounded-full overflow-hidden">
                <div 
                  className="bg-indigo-600 h-full rounded-full transition-all duration-500"
                  style={{ width: `${overallPercentage}%` }}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Chapters Table of Contents */}
      <div className="max-h-[340px] overflow-y-auto divide-y divide-gray-100">
        {chapters.map((ch, index) => {
          const isCurrent = ch.id === currentPostId;
          const progress = userProgressMap[ch.id] || 0;
          const isRead = progress >= 95;
          const isReading = progress > 0 && progress < 95;
          const isHiddenByR18 = isR18FilterActive && ch.isR18;

          return (
            <button
              key={ch.id}
              onClick={() => {
                if (isHiddenByR18) {
                  showToast(
                    isMinorLocked
                      ? "🛡️ 未满 18 周岁账号已强制锁定 R-18 合规保护，敏感章节不可访问"
                      : "🛡️ 已开启 R-18 过滤保护，部分敏感章节已自动为您隐藏"
                  );
                  return;
                }
                onSelectPost(ch.id);
              }}
              disabled={isCurrent}
              className={`w-full flex items-center justify-between p-3 text-left transition-all select-none ${
                isCurrent 
                  ? 'bg-indigo-50/30 font-bold border-l-2 border-indigo-600 pl-2.5' 
                  : isHiddenByR18
                    ? 'opacity-60 bg-gray-50/70 cursor-not-allowed hover:bg-gray-100/70'
                    : 'cursor-pointer hover:bg-gray-50/75'
              }`}
            >
              <div className="min-w-0 flex-1 flex items-start gap-2.5">
                {/* Order Index Badge */}
                <div className={`h-5 w-5 rounded-md flex items-center justify-center text-[10px] font-mono font-bold shrink-0 mt-0.5 ${
                  isCurrent 
                    ? 'bg-indigo-600 text-white' 
                    : isHiddenByR18
                      ? 'bg-gray-200 text-gray-400'
                      : 'bg-gray-100 text-gray-500'
                }`}>
                  {ch.seriesOrder || (index + 1)}
                </div>

                {/* Chapter Title */}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {isHiddenByR18 ? (
                      <p className="text-xs text-gray-400 font-medium italic flex items-center gap-1">
                        <Lock className="h-3 w-3 text-gray-400 shrink-0" />
                        <span>[限制级章节 · 已开启保护遮罩]</span>
                      </p>
                    ) : (
                      <p className={`text-xs truncate ${isCurrent ? 'text-indigo-950 font-bold' : 'text-gray-800 font-medium'}`}>
                        {ch.title}
                      </p>
                    )}
                    {ch.isR18 && (
                      <span className="px-1 py-0.2 bg-red-50 text-red-600 text-[8px] font-extrabold rounded-sm border border-red-100 scale-90 shrink-0">
                        R18
                      </span>
                    )}
                  </div>
                  
                  {/* Author / Wordcount or Meta info */}
                  <p className="text-[10px] text-gray-400 mt-0.5 flex items-center gap-1.5 font-medium">
                    <span>{new Date(ch.createdAt).toLocaleDateString()}</span>
                    <span>•</span>
                    <span>{ch.content.length} 字</span>
                  </p>
                </div>
              </div>

              {/* Status / Navigation indicator */}
              <div className="shrink-0 pl-2 flex items-center gap-1.5">
                {isCurrent ? (
                  <span className="text-[10px] font-extrabold text-indigo-600 bg-indigo-50 border border-indigo-100 px-1.5 py-0.5 rounded-md animate-pulse">
                    正在阅读
                  </span>
                ) : isHiddenByR18 ? (
                  <span className="text-[9px] font-bold text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded-md flex items-center gap-0.5">
                    <Lock className="h-2.5 w-2.5" />
                    已保护
                  </span>
                ) : user ? (
                  isRead ? (
                    <span className="flex items-center gap-0.5 text-[9px] text-emerald-600 font-bold bg-emerald-50 border border-emerald-100/50 px-1.5 py-0.5 rounded-md">
                      <Check className="h-3 w-3 text-emerald-600 stroke-[3px]" />
                      已读完
                    </span>
                  ) : isReading ? (
                    <span className="text-[9px] text-amber-600 font-bold bg-amber-50 border border-amber-100/50 px-1.5 py-0.5 rounded-md">
                      已读 {Math.round(progress)}%
                    </span>
                  ) : (
                    <span className="text-[9px] text-gray-400 bg-gray-50 border border-gray-150/40 px-1.5 py-0.5 rounded-md">
                      未读
                    </span>
                  )
                ) : (
                  <ArrowRight className="h-3 w-3 text-gray-300" />
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
