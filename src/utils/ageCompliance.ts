import type { AppUser } from '../types';

export type AuthorTagType = 'all_ages' | 'r18';
export type AuthorNoteTheme = 'warm_paper' | 'ink_gold' | 'indigo_mist' | 'rose_silk';

export interface AuthorNoteThemeConfig {
  id: AuthorNoteTheme;
  label: string;
  description: string;
  containerClass: string;
  badgeClass: string;
  accentTextClass: string;
  sealClass: string;
  dividerClass: string;
}

export const AUTHOR_NOTE_THEMES: Record<AuthorNoteTheme, AuthorNoteThemeConfig> = {
  warm_paper: {
    id: 'warm_paper',
    label: '宣纸暖韵',
    description: '温润米色纸墨，典雅舒朗',
    containerClass: 'bg-[#faf6f0] border-[#e6dccf] text-stone-800',
    badgeClass: 'bg-amber-900/8 text-amber-900 border border-amber-900/15',
    accentTextClass: 'text-amber-900/80',
    sealClass: 'bg-amber-800 text-[#fdfaf6]',
    dividerClass: 'border-[#ebe1d4]',
  },
  ink_gold: {
    id: 'ink_gold',
    label: '金笺墨意',
    description: '微光素金描边，沉稳有度',
    containerClass: 'bg-gradient-to-br from-[#fcf9f2] to-[#f6efe2] border-amber-300/60 text-stone-800',
    badgeClass: 'bg-amber-100/80 text-amber-950 border border-amber-300/70',
    accentTextClass: 'text-amber-800',
    sealClass: 'bg-stone-900 text-amber-200',
    dividerClass: 'border-amber-200/70',
  },
  indigo_mist: {
    id: 'indigo_mist',
    label: '烟青书卷',
    description: '靛青淡雅留白，清隽沉静',
    containerClass: 'bg-gradient-to-br from-[#f8f9fc] to-[#f1f3f8] border-indigo-200/70 text-slate-800',
    badgeClass: 'bg-indigo-50 text-indigo-800 border border-indigo-200/80',
    accentTextClass: 'text-indigo-800',
    sealClass: 'bg-indigo-900 text-indigo-50',
    dividerClass: 'border-indigo-100',
  },
  rose_silk: {
    id: 'rose_silk',
    label: '绛纱浅笺',
    description: '柔粉暖绸质感，温柔缱绻',
    containerClass: 'bg-gradient-to-br from-[#fdf8f7] to-[#f9f0ee] border-rose-200/70 text-stone-800',
    badgeClass: 'bg-rose-50 text-rose-800 border border-rose-200/80',
    accentTextClass: 'text-rose-800',
    sealClass: 'bg-rose-900 text-rose-50',
    dividerClass: 'border-rose-200/60',
  },
};

export const AUTHOR_SCHEDULE_PRESETS = [
  '每周日更新',
  '周更·两到三章',
  '隔日更新',
  '随缘掉章',
  '已完结·番外掉落中',
  '暂休整理大纲中',
];

/**
 * Normalize and validate YYYY-MM-DD birthday string and return real chronological age.
 * Returns null if missing or invalid so empty birthdays are never misclassified as minors.
 */
export function calculateAgeFromBirthday(birthday?: string | null): number | null {
  if (!birthday || typeof birthday !== 'string') return null;
  const trimmed = birthday.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  if (year < 1900 || month < 1 || month > 12 || day < 1 || day > 31) return null;

  const birthDate = new Date(year, month - 1, day);
  if (
    birthDate.getFullYear() !== year ||
    birthDate.getMonth() !== month - 1 ||
    birthDate.getDate() !== day
  ) {
    return null;
  }

  const today = new Date();
  let age = today.getFullYear() - year;
  const monthDiff = today.getMonth() + 1 - month;
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < day)) {
    age -= 1;
  }
  return age < 0 ? 0 : age;
}

export function isMinorFromBirthday(birthday?: string | null): boolean {
  const age = calculateAgeFromBirthday(birthday);
  return age !== null && age < 18;
}

export function getEffectiveR18Preferences(user?: Pick<AppUser, 'birthday' | 'filterR18' | 'autoBlurR18'> | null): {
  isMinorLocked: boolean;
  age: number | null;
  filterR18: boolean;
  autoBlurR18: boolean;
} {
  const age = calculateAgeFromBirthday(user?.birthday);
  const isMinorLocked = age !== null && age < 18;
  if (isMinorLocked) {
    return {
      isMinorLocked: true,
      age,
      filterR18: true,
      autoBlurR18: true,
    };
  }
  return {
    isMinorLocked: false,
    age,
    filterR18: user?.filterR18 ?? true,
    autoBlurR18: user?.autoBlurR18 ?? false,
  };
}

export function normalizeAuthorTag(tag?: string | null): AuthorTagType {
  return String(tag || '').trim().toLowerCase() === 'r18' ? 'r18' : 'all_ages';
}

export function isR18AuthorTag(author?: Pick<AppUser, 'authorTag'> | null): boolean {
  return normalizeAuthorTag(author?.authorTag) === 'r18';
}

export function isR18FilterEnabledForUser(
  user?: Pick<AppUser, 'birthday' | 'filterR18' | 'autoBlurR18'> | null
): boolean {
  return getEffectiveR18Preferences(user).filterR18;
}

export function shouldFilterR18Author(
  author?: Pick<AppUser, 'authorTag'> | null,
  viewer?: Pick<AppUser, 'birthday' | 'filterR18' | 'autoBlurR18'> | null
): boolean {
  return isR18FilterEnabledForUser(viewer) && isR18AuthorTag(author);
}

export function normalizeAuthorNoteTheme(theme?: string | null): AuthorNoteTheme {
  if (theme === 'ink_gold' || theme === 'indigo_mist' || theme === 'rose_silk' || theme === 'warm_paper') {
    return theme;
  }
  return 'warm_paper';
}

export function getAuthorTagMeta(tag?: AuthorTagType | string | null): {
  value: AuthorTagType;
  label: string;
  shortLabel: string;
  description: string;
  badgeClass: string;
} {
  const normalized = normalizeAuthorTag(tag);
  if (normalized === 'r18') {
    return {
      value: 'r18',
      label: 'R18',
      shortLabel: 'R18',
      description: '含成人向 / R18 创作内容',
      badgeClass: 'bg-rose-50 text-rose-700 border border-rose-200/80',
    };
  }
  return {
    value: 'all_ages',
    label: '全年龄',
    shortLabel: '全年龄',
    description: '适合全年龄段读者阅读',
    badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200/80',
  };
}
