import { db } from '../firebase';
import { doc, getDoc, setDoc, updateDoc, increment, collection, query, where, getDocs } from 'firebase/firestore';
import { ReadingTimeStats, UserStreak } from '../types';

/**
 * Centrally evaluates user metrics (such as bookmark collections and likes)
 * and awards corresponding badges dynamically.
 */
export async function evaluateUserAchievements(userId: string, username: string): Promise<string[]> {
  if (!userId) return [];
  
  const earnedBadges: string[] = [];
  try {
    const streakRef = doc(db, 'user_streaks', userId);
    const streakSnap = await getDoc(streakRef);
    let currentBadges: string[] = [];
    let currentStreak = 0;
    let history: string[] = [];

    if (streakSnap.exists()) {
      const data = streakSnap.data() as UserStreak;
      currentBadges = data.badges || [];
      currentStreak = data.streakCount || 0;
      history = data.history || [];
    }

    const updatedBadges = [...currentBadges];

    // 1. 初来乍到 (Unconditional first-day registration badge)
    if (!updatedBadges.includes('初来乍到')) {
      updatedBadges.push('初来乍到');
    }

    // 2. 连续七天 (7-day punch-in streak badge)
    if (currentStreak >= 7 && !updatedBadges.includes('连续七天')) {
      updatedBadges.push('连续七天');
    }

    // 3. 全勤读者 (Attendance badge if logged history count >= 20 days)
    if (history.length >= 20 && !updatedBadges.includes('全勤读者')) {
      updatedBadges.push('全勤读者');
    }

    // 4. 藏书家 (Collector badge: Bookmarks count >= 50)
    try {
      const bookmarksRef = collection(db, 'bookmarks');
      const bookmarksQuery = query(bookmarksRef, where('userId', '==', userId));
      const bookmarksSnap = await getDocs(bookmarksQuery);
      if (bookmarksSnap.size >= 50 && !updatedBadges.includes('藏书家')) {
        updatedBadges.push('藏书家');
      } else if (bookmarksSnap.size >= 5 && !updatedBadges.includes('图书收集者') && !updatedBadges.includes('藏书家')) {
        // A smaller helper badge for easier early unlock
        updatedBadges.push('图书收集者');
      }
    } catch (e) {
      console.warn("Failed checking bookmark count for badges:", e);
    }

    // 5. 点赞狂魔 (Liking addict badge: Liked posts >= 100 or >= 10 for enthusiast)
    try {
      const postsRef = collection(db, 'posts');
      const likesQuery = query(postsRef, where('likers', 'array-contains', userId));
      const likesSnap = await getDocs(likesQuery);
      if (likesSnap.size >= 100 && !updatedBadges.includes('点赞狂魔')) {
        updatedBadges.push('点赞狂魔');
      } else if (likesSnap.size >= 10 && !updatedBadges.includes('点赞达人') && !updatedBadges.includes('点赞狂魔')) {
        // Early tier
        updatedBadges.push('点赞达人');
      }
    } catch (e) {
      console.warn("Failed checking likes for badges:", e);
    }

    // If any new badges were earned, write back to database
    if (updatedBadges.length !== currentBadges.length) {
      if (streakSnap.exists()) {
        await updateDoc(streakRef, { badges: updatedBadges });
      } else {
        await setDoc(streakRef, {
          id: userId,
          userId,
          username,
          streakCount: currentStreak,
          lastCheckedIn: '',
          history: [],
          badges: updatedBadges,
          updatedAt: new Date().toISOString()
        });
      }
    }

    return updatedBadges;
  } catch (err) {
    console.warn("Failed evaluating achievements:", err);
    return [];
  }
}

/**
 * Tracks and increments the user's reading time by 1 minute.
 * Checks and updates relevant achievements on the fly.
 */
export async function incrementReadingTime(
  userId: string,
  username: string,
  minutes: number = 1
): Promise<ReadingTimeStats | null> {
  if (!userId) return null;

  try {
    const todayStr = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    const statsRef = doc(db, 'reading_time_stats', userId);
    const statsSnap = await getDoc(statsRef);

    let totalMinutes = minutes;
    let monthlyMinutes = minutes;
    let weeklyMinutes = minutes;
    let history: { [dateStr: string]: number } = { [todayStr]: minutes };

    if (statsSnap.exists()) {
      const data = statsSnap.data() as ReadingTimeStats;
      totalMinutes = (data.totalMinutes || 0) + minutes;
      monthlyMinutes = (data.monthlyMinutes || 0) + minutes;
      weeklyMinutes = (data.weeklyMinutes || 0) + minutes;
      
      history = data.history || {};
      history[todayStr] = (history[todayStr] || 0) + minutes;

      // Update in firestore
      await updateDoc(statsRef, {
        totalMinutes: increment(minutes),
        monthlyMinutes: increment(minutes),
        weeklyMinutes: increment(minutes),
        lastReadDate: todayStr,
        [`history.${todayStr}`]: increment(minutes)
      });
    } else {
      // Create new document
      await setDoc(statsRef, {
        id: userId,
        userId,
        totalMinutes,
        monthlyMinutes,
        weeklyMinutes,
        lastReadDate: todayStr,
        history
      });
    }

    // Check night owl achievement if reading between 1 AM and 5 AM
    const currentHour = new Date().getHours();
    if (currentHour >= 1 && currentHour <= 5) {
      await incrementNightOwlCount(userId, username);
    }

    return {
      id: userId,
      userId,
      totalMinutes,
      monthlyMinutes,
      weeklyMinutes,
      lastReadDate: todayStr,
      history
    };
  } catch (err) {
    console.warn("Failed to increment reading time:", err);
    return null;
  }
}

/**
 * Helper to award a specific badge to a user if they don't already have it
 */
export async function awardBadge(userId: string, username: string, badgeName: string): Promise<string[] | null> {
  if (!userId) return null;
  try {
    const streakRef = doc(db, 'user_streaks', userId);
    const streakSnap = await getDoc(streakRef);
    let badges: string[] = [];

    if (streakSnap.exists()) {
      const data = streakSnap.data() as UserStreak;
      badges = data.badges || [];
      if (badges.includes(badgeName)) {
        return badges; // already awarded
      }
      badges.push(badgeName);
      await updateDoc(streakRef, { badges });
    } else {
      badges = [badgeName];
      await setDoc(streakRef, {
        id: userId,
        userId,
        username,
        streakCount: 0,
        lastCheckedIn: '',
        history: [],
        badges,
        updatedAt: new Date().toISOString()
      });
    }
    return badges;
  } catch (err) {
    console.warn(`Failed to award badge "${badgeName}":`, err);
    return null;
  }
}

/**
 * Tracks and awards Night Owl badge if the user has read between 1-5 AM over 10 times
 */
async function incrementNightOwlCount(userId: string, username: string) {
  try {
    const owlRef = doc(db, 'user_night_owl_counts', userId);
    const owlSnap = await getDoc(owlRef);
    let count = 1;

    if (owlSnap.exists()) {
      count = (owlSnap.data().count || 0) + 1;
      await updateDoc(owlRef, { count: increment(1) });
    } else {
      await setDoc(owlRef, { userId, count: 1 });
    }

    if (count >= 10) {
      await awardBadge(userId, username, '夜猫子');
    }
  } catch (err) {
    console.warn("Failed to increment night owl count:", err);
  }
}

/**
 * Calculates a user's reader level based on total minutes read.
 * Base Level is 1. Level up every 5 minutes. Max Level is 10.
 */
export function calculateReaderLevel(totalMinutes: number): number {
  if (!totalMinutes || totalMinutes <= 0) return 1;
  const level = Math.floor(totalMinutes / 5) + 1;
  return Math.min(10, level);
}

