import React from 'react';
import { Calendar, Feather, ShieldAlert, Sparkles } from 'lucide-react';
import { motion } from 'motion/react';
import {
  AUTHOR_NOTE_THEMES,
  AuthorNoteTheme,
  AuthorTagType,
  getAuthorTagMeta,
  normalizeAuthorNoteTheme,
  normalizeAuthorTag,
} from '../utils/ageCompliance';

interface AuthorNoteCardProps {
  authorName?: string;
  authorTag?: AuthorTagType | string | null;
  authorSchedule?: string | null;
  updatePlan?: string | null;
  theme?: AuthorNoteTheme | string | null;
  compact?: boolean;
  emptyFallback?: string;
  className?: string;
  showHeader?: boolean;
}

export const AuthorNoteCard: React.FC<AuthorNoteCardProps> = ({
  authorName,
  authorTag,
  authorSchedule,
  updatePlan,
  theme,
  compact = false,
  emptyFallback = '作者暂未留下寄语，静候佳音。',
  className = '',
  showHeader = true,
}) => {
  const normalizedTheme = normalizeAuthorNoteTheme(theme);
  const themeCfg = AUTHOR_NOTE_THEMES[normalizedTheme];
  const normalizedTag = normalizeAuthorTag(authorTag);
  const tagMeta = getAuthorTagMeta(normalizedTag);
  const cleanSchedule = String(authorSchedule || '').trim();
  const cleanNote = String(updatePlan || '').trim();

  if (compact) {
    return (
      <div
        className={`rounded-2xl border p-3.5 transition-colors ${themeCfg.containerClass} ${className}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`inline-flex items-center justify-center w-6 h-6 rounded-lg text-[11px] font-serif font-bold shrink-0 ${themeCfg.sealClass}`}
              aria-hidden="true"
            >
              札
            </span>
            <span className={`text-xs font-medium tracking-wide ${themeCfg.accentTextClass}`}>
              作者的话
            </span>
            {cleanSchedule && (
              <span className="text-[11px] text-stone-500 truncate">
                · {cleanSchedule}
              </span>
            )}
          </div>
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium shrink-0 ${tagMeta.badgeClass}`}
          >
            {normalizedTag === 'r18' ? (
              <ShieldAlert className="w-3 h-3" />
            ) : (
              <Sparkles className="w-3 h-3" />
            )}
            {tagMeta.label}
          </span>
        </div>
        <p className="text-xs leading-relaxed text-stone-700 line-clamp-2 whitespace-pre-line">
          {cleanNote || emptyFallback}
        </p>
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={`relative overflow-hidden rounded-3xl border shadow-sm transition-colors ${themeCfg.containerClass} ${className}`}
    >
      {/* Subtle decorative corner watermark */}
      <div
        className="pointer-events-none select-none absolute -right-3 -bottom-5 text-7xl font-serif opacity-[0.04] tracking-widest"
        aria-hidden="true"
      >
        衡
      </div>

      <div className="p-5 sm:p-6">
        {showHeader && (
          <div
            className={`flex flex-wrap items-center justify-between gap-3 pb-3.5 mb-3.5 border-b ${themeCfg.dividerClass}`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`inline-flex items-center justify-center w-8 h-8 rounded-xl text-xs font-serif font-bold shadow-xs shrink-0 ${themeCfg.sealClass}`}
                aria-hidden="true"
              >
                札
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-serif font-bold tracking-wider text-stone-900">
                    作者的话
                  </h3>
                  {authorName && (
                    <span className="text-xs text-stone-500 truncate">
                      · {authorName}
                    </span>
                  )}
                </div>
                {cleanSchedule && (
                  <p className={`mt-0.5 flex items-center gap-1.5 text-xs ${themeCfg.accentTextClass}`}>
                    <Calendar className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{cleanSchedule}</span>
                  </p>
                )}
              </div>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium shrink-0 ${tagMeta.badgeClass}`}
              title={tagMeta.description}
            >
              {normalizedTag === 'r18' ? (
                <ShieldAlert className="w-3.5 h-3.5" />
              ) : (
                <Feather className="w-3.5 h-3.5" />
              )}
              <span>{tagMeta.label}</span>
            </span>
          </div>
        )}

        <div className="text-sm leading-relaxed text-stone-700 whitespace-pre-line font-sans">
          {cleanNote || (
            <span className="text-stone-400 italic">{emptyFallback}</span>
          )}
        </div>
      </div>
    </motion.div>
  );
};
