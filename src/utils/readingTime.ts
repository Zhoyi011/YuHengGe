import { ReadingTimeStats, UserStreak } from '../types';
import * as supabaseDb from '../lib/supabaseDb';
import { safeLocalStorage, safeSessionStorage } from './safeStorage';
import {
  bumpCachedReadingMinutes,
  getCachedUserStreak,
  isQuotaPaused,
  isRateLimitOrTransientError,
  markQuotaPaused,
  setCachedUserStreak,
} from './dataCache';

const ACHIEVEMENT_COOLDOWN_MS = 12 * 60 * 60 * 1000;
const READING_FLUSH_THRESHOLD_MINUTES = 5;

const pendingMinutesMap = new Map<string, number>();

function getPendingMinutesKey(userId: string): string {
  return `pending_reading_minutes_${userId}`;
}

function readPendingMinutes(userId: string): number {
  if (pendingMinutesMap.has(userId)) {
    return pendingMinutesMap.get(userId) || 0;
  }
  const raw = safeLocalStorage.getItem(getPendingMinutesKey(userId));
  const parsed = raw ? parseInt(raw, 10) : 0;
  const safeVal = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  pendingMinutesMap.set(userId, safeVal);
  return safeVal;
}

function writePendingMinutes(userId: string, minutes: number): void {
  const safeVal = Math.max(0, Math.floor(minutes));
  pendingMinutesMap.set(userId, safeVal);
  if (safeVal === 0) {
    safeLocalStorage.removeItem(getPendingMinutesKey(userId));
  } else {
    safeLocalStorage.setItem(getPendingMinutesKey(userId), String(safeVal));
  }
}

export async function evaluateUserAchievements(
  userId: string,
  username: string,
  force = false
): Promise<string[]> {
  if (!userId) return [];
  if (!force && isQuotaPaused()) return [];

  const cooldownKey = `achievements_eval_v2_${userId}`;
  if (!force) {
    const lastEvalRaw =
      safeLocalStorage.getItem(cooldownKey) ||
      safeSessionStorage.getItem(`achievements_eval_at_${userId}`);
    if (lastEvalRaw) {
      const elapsed = Date.now() - Number(lastEvalRaw);
      if (!Number.isNaN(elapsed) && elapsed < ACHIEVEMENT_COOLDOWN_MS) {
        return [];
      }
    }
  }
  safeLocalStorage.setItem(cooldownKey, String(Date.now()));

  try {
    const existingStreak = await getCachedUserStreak(userId, force);
    const currentBadges = existingStreak?.badges || [];
    const currentStreak = existingStreak?.streakCount || 0;
    const history = existingStreak?.history || [];

    if (
      existingStreak &&
      currentBadges.includes('初来乍到') &&
      (currentStreak < 7 || currentBadges.includes('连续七天')) &&
      (history.length < 20 || currentBadges.includes('全勤读者')) &&
      currentBadges.includes('藏书家') &&
      currentBadges.includes('点赞狂魔')
    ) {
      return currentBadges;
    }

    const updatedBadges = [...currentBadges];

    if (!updatedBadges.includes('初来乍到')) {
      updatedBadges.push('初来乍到');
    }
    if (currentStreak >= 7 && !updatedBadges.includes('连续七天')) {
      updatedBadges.push('连续七天');
    }
    if (history.length >= 20 && !updatedBadges.includes('全勤读者')) {
      updatedBadges.push('全勤读者');
    }

    if (!updatedBadges.includes('藏书家')) {
      try {
        const bookmarkCount = await supabaseDb.countUserBookmarks(userId);
        if (bookmarkCount >= 50 && !updatedBadges.includes('藏书家')) {
          updatedBadges.push('藏书家');
        } else if (
          bookmarkCount >= 5 &&
          !updatedBadges.includes('图书收集者') &&
          !updatedBadges.includes('藏书家')
        ) {
          updatedBadges.push('图书收集者');
        }
      } catch (e) {
        if (isRateLimitOrTransientError(e)) {
          markQuotaPaused(true);
          return currentBadges;
        }
        console.warn('Failed checking bookmark count for badges:', e);
      }
    }

    if (!updatedBadges.includes('点赞狂魔')) {
      try {
        const likeCount = await supabaseDb.countUserLikedPosts(userId);
        if (likeCount >= 100 && !updatedBadges.includes('点赞狂魔')) {
          updatedBadges.push('点赞狂魔');
        } else if (
          likeCount >= 10 &&
          !updatedBadges.includes('点赞达人') &&
          !updatedBadges.includes('点赞狂魔')
        ) {
          updatedBadges.push('点赞达人');
        }
      } catch (e) {
        if (isRateLimitOrTransientError(e)) {
          markQuotaPaused(true);
          return currentBadges;
        }
        console.warn('Failed checking likes for badges:', e);
      }
    }

    if (updatedBadges.length !== currentBadges.length) {
      const nowIso = new Date().toISOString();
      const nextStreakObj: UserStreak = existingStreak
        ? {
            ...existingStreak,
            badges: updatedBadges,
            updatedAt: nowIso,
          }
        : {
            id: userId,
            userId,
            username,
            streakCount: currentStreak,
            lastCheckedIn: '',
            history: [],
            badges: updatedBadges,
            updatedAt: nowIso,
          };
      await supabaseDb.upsertUserStreak(nextStreakObj);
      setCachedUserStreak(userId, nextStreakObj);
    }

    return updatedBadges;
  } catch (err) {
    if (isRateLimitOrTransientError(err)) {
      markQuotaPaused(true);
    } else {
      console.warn('Failed evaluating achievements:', err);
    }
    return [];
  }
}

export async function bufferReadingMinute(
  userId: string,
  username: string,
  minutes: number = 1
): Promise<number> {
  if (!userId || minutes <= 0) return 0;

  const nextPending = readPendingMinutes(userId) + minutes;
  writePendingMinutes(userId, nextPending);
  bumpCachedReadingMinutes(userId, minutes);

  if (nextPending >= READING_FLUSH_THRESHOLD_MINUTES && !isQuotaPaused()) {
    await flushReadingTime(userId, username);
    return readPendingMinutes(userId);
  }

  return nextPending;
}

export async function flushReadingTime(
  userId: string,
  username: string
): Promise<void> {
  if (!userId || isQuotaPaused()) return;
  const pending = readPendingMinutes(userId);
  if (pending <= 0) return;

  writePendingMinutes(userId, 0);

  try {
    const todayStr = new Date().toISOString().slice(0, 10);
    await supabaseDb.addReadingMinutesRpc(pending, todayStr);

    const currentHour = new Date().getHours();
    if (currentHour >= 1 && currentHour <= 5) {
      const owlSessionKey = `night_owl_counted_${userId}_${todayStr}`;
      if (!safeLocalStorage.getItem(owlSessionKey) && !safeSessionStorage.getItem(owlSessionKey)) {
        safeLocalStorage.setItem(owlSessionKey, '1');
        await incrementNightOwlCount(userId, username);
      }
    }
  } catch (err) {
    writePendingMinutes(userId, readPendingMinutes(userId) + pending);
    if (isRateLimitOrTransientError(err)) {
      markQuotaPaused(true);
    } else {
      console.warn('Failed to flush reading time:', err);
    }
  }
}

export async function incrementReadingTime(
  userId: string,
  username: string,
  minutes: number = 1
): Promise<ReadingTimeStats | null> {
  if (!userId || isQuotaPaused()) return null;

  try {
    const todayStr = new Date().toISOString().slice(0, 10);
    const updated = await supabaseDb.addReadingMinutesRpc(minutes, todayStr);
    bumpCachedReadingMinutes(userId, minutes);

    const currentHour = new Date().getHours();
    if (currentHour >= 1 && currentHour <= 5) {
      const owlSessionKey = `night_owl_counted_${userId}_${todayStr}`;
      if (!safeLocalStorage.getItem(owlSessionKey) && !safeSessionStorage.getItem(owlSessionKey)) {
        safeLocalStorage.setItem(owlSessionKey, '1');
        await incrementNightOwlCount(userId, username);
      }
    }

    return (
      updated || {
        id: userId,
        userId,
        totalMinutes: minutes,
        monthlyMinutes: minutes,
        weeklyMinutes: minutes,
        lastReadDate: todayStr,
        history: { [todayStr]: minutes },
      }
    );
  } catch (err) {
    if (isRateLimitOrTransientError(err)) {
      markQuotaPaused(true);
    } else {
      console.warn('Failed to increment reading time:', err);
    }
    return null;
  }
}

export async function awardBadge(
  userId: string,
  username: string,
  badgeName: string
): Promise<string[] | null> {
  if (!userId || isQuotaPaused()) return null;
  try {
    const existing = await getCachedUserStreak(userId);
    const currentBadges = existing?.badges || [];
    if (currentBadges.includes(badgeName)) {
      return currentBadges;
    }
    const updatedBadges = [...currentBadges, badgeName];
    const nowIso = new Date().toISOString();
    const nextStreak: UserStreak = existing
      ? { ...existing, badges: updatedBadges, updatedAt: nowIso }
      : {
          id: userId,
          userId,
          username,
          streakCount: 0,
          lastCheckedIn: '',
          history: [],
          badges: updatedBadges,
          updatedAt: nowIso,
        };
    await supabaseDb.upsertUserStreak(nextStreak);
    setCachedUserStreak(userId, nextStreak);
    return updatedBadges;
  } catch (err) {
    if (isRateLimitOrTransientError(err)) {
      markQuotaPaused(true);
    } else {
      console.warn(`Failed to award badge "${badgeName}":`, err);
    }
    return null;
  }
}

async function incrementNightOwlCount(userId: string, username: string) {
  if (isQuotaPaused()) return;
  try {
    const count = await supabaseDb.incrementNightOwlCountRpc();
    if (count >= 10) {
      await awardBadge(userId, username, '夜猫子');
    }
  } catch (err) {
    if (isRateLimitOrTransientError(err)) {
      markQuotaPaused(true);
    } else {
      console.warn('Failed to increment night owl count:', err);
    }
  }
}

export function calculateReaderLevel(totalMinutes: number): number {
  if (!totalMinutes || totalMinutes <= 0) return 1;
  const level = Math.floor(totalMinutes / 5) + 1;
  return Math.min(10, level);
}
