import { AppUser, UserStreak } from '../types';
import * as supabaseDb from '../lib/supabaseDb';
import {
  getCachedUserStreak,
  isRateLimitOrTransientError,
  markQuotaPaused,
  setCachedUserStreak,
} from './dataCache';

export interface CheckInResult {
  success: boolean;
  message: string;
  streakDays: number;
  badges: string[];
  newBadgesAwarded: string[];
}

export function getLocalDateString(offsetDays: number = 0): string {
  const d = new Date();
  if (offsetDays !== 0) {
    d.setDate(d.getDate() + offsetDays);
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export async function performDailyCheckIn(user: AppUser): Promise<CheckInResult> {
  if (!user || !user.uid) {
    return {
      success: false,
      message: '请先登录后再参与每日阅读打卡。',
      streakDays: 0,
      badges: [],
      newBadgesAwarded: [],
    };
  }

  const today = getLocalDateString(0);
  const yesterday = getLocalDateString(-1);

  if (user.lastCheckInDate === today) {
    return {
      success: false,
      message: '今日已完成打卡，明天再来哦~ 💖',
      streakDays: user.streakDays || 0,
      badges: user.badges || [],
      newBadgesAwarded: [],
    };
  }

  try {
    const [latestUser, cachedStreak] = await Promise.all([
      supabaseDb.getUserById(user.uid),
      getCachedUserStreak(user.uid),
    ]);

    const userData = latestUser || ({} as Partial<AppUser>);
    const streakData = (cachedStreak || {}) as Partial<UserStreak>;

    const currentLastCheckIn =
      userData.lastCheckInDate || streakData.lastCheckedIn || user.lastCheckInDate || '';
    const currentStreak =
      typeof userData.streakDays === 'number'
        ? userData.streakDays
        : typeof streakData.streakCount === 'number'
          ? streakData.streakCount
          : user.streakDays || 0;

    const currentBadges: string[] = Array.from(
      new Set([
        ...(userData.badges || []),
        ...(streakData.badges || []),
        ...(user.badges || []),
      ])
    );

    if (currentLastCheckIn === today) {
      return {
        success: false,
        message: '今日已完成打卡，明天再来哦~ 💖',
        streakDays: currentStreak,
        badges: currentBadges,
        newBadgesAwarded: [],
      };
    }

    let nextStreak = 1;
    if (currentLastCheckIn === yesterday) {
      nextStreak = currentStreak + 1;
    }

    const updatedBadges = [...currentBadges];
    const newBadgesAwarded: string[] = [];

    const checkAndAward = (badgeName: string) => {
      if (!updatedBadges.includes(badgeName)) {
        updatedBadges.push(badgeName);
        newBadgesAwarded.push(badgeName);
      }
    };

    if (nextStreak >= 1) checkAndAward('初来乍到');
    if (nextStreak >= 3) checkAndAward('渐入佳境');
    if (nextStreak >= 7) checkAndAward('初级书虫');
    if (nextStreak >= 14) checkAndAward('博览群书');
    if (nextStreak >= 30) checkAndAward('嗜书如命');
    if (nextStreak >= 100) checkAndAward('传世书圣');

    const nowIso = new Date().toISOString();

    await supabaseDb.updateUser(user.uid, {
      lastCheckInDate: today,
      streakDays: nextStreak,
      badges: updatedBadges,
    });

    const nextHistory = Array.from(new Set([...(streakData.history || []), today]));
    const updatedStreakObj: UserStreak = {
      id: user.uid,
      userId: user.uid,
      username: user.username,
      streakCount: nextStreak,
      lastCheckedIn: today,
      history: nextHistory,
      badges: updatedBadges,
      updatedAt: nowIso,
    };

    await supabaseDb.upsertUserStreak(updatedStreakObj);
    setCachedUserStreak(user.uid, updatedStreakObj);

    const congratsMsg =
      newBadgesAwarded.length > 0
        ? `打卡成功！已连续打卡 ${nextStreak} 天！🎉\n解锁新成就勋章：【${newBadgesAwarded.join('、')}】！`
        : `打卡成功！已连续打卡 ${nextStreak} 天！🎉`;

    return {
      success: true,
      message: congratsMsg,
      streakDays: nextStreak,
      badges: updatedBadges,
      newBadgesAwarded,
    };
  } catch (err) {
    if (isRateLimitOrTransientError(err)) {
      markQuotaPaused(true);
    }
    throw err;
  }
}
