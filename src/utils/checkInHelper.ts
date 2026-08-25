import { doc, getDoc, updateDoc, setDoc, arrayUnion } from 'firebase/firestore';
import { db } from '../firebase';
import { AppUser, UserStreak } from '../types';

export interface CheckInResult {
  success: boolean;
  message: string;
  streakDays: number;
  badges: string[];
  newBadgesAwarded: string[];
}

/**
 * Gets local current date string in YYYY-MM-DD format
 */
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

/**
 * Centrally performs check-in logic against Firestore users/{uid} and user_streaks/{uid}
 */
export async function performDailyCheckIn(user: AppUser): Promise<CheckInResult> {
  if (!user || !user.firebaseUid) {
    return {
      success: false,
      message: '请先登录后再参与每日阅读打卡。',
      streakDays: 0,
      badges: [],
      newBadgesAwarded: []
    };
  }

  const today = getLocalDateString(0);
  const yesterday = getLocalDateString(-1);

  const userRef = doc(db, 'users', user.firebaseUid);
  const streakRef = doc(db, 'user_streaks', user.firebaseUid);

  // Fetch latest state from Firestore
  const [userSnap, streakSnap] = await Promise.all([
    getDoc(userRef),
    getDoc(streakRef)
  ]);

  const userData = userSnap.exists() ? userSnap.data() : {};
  const streakData = (streakSnap.exists() ? streakSnap.data() : {}) as Partial<UserStreak>;

  const currentLastCheckIn = userData.lastCheckInDate || streakData.lastCheckedIn || user.lastCheckInDate || '';
  const currentStreak = typeof userData.streakDays === 'number' 
    ? userData.streakDays 
    : typeof streakData.streakCount === 'number' 
    ? streakData.streakCount 
    : user.streakDays || 0;

  const currentBadges: string[] = Array.from(new Set([
    ...(userData.badges || []),
    ...(streakData.badges || []),
    ...(user.badges || [])
  ]));

  // Check if already checked in today
  if (currentLastCheckIn === today) {
    return {
      success: false,
      message: '今日已完成打卡，明天再来哦~ 💖',
      streakDays: currentStreak,
      badges: currentBadges,
      newBadgesAwarded: []
    };
  }

  // Calculate new streak count
  let nextStreak = 1;
  if (currentLastCheckIn === yesterday) {
    nextStreak = currentStreak + 1;
  } else {
    nextStreak = 1; // Broken streak or first check-in
  }

  // Badge settlement logic
  const updatedBadges = [...currentBadges];
  const newBadgesAwarded: string[] = [];

  const checkAndAward = (badgeName: string) => {
    if (!updatedBadges.includes(badgeName)) {
      updatedBadges.push(badgeName);
      newBadgesAwarded.push(badgeName);
    }
  };

  // Milestone awards
  if (nextStreak >= 1) checkAndAward('初来乍到');
  if (nextStreak >= 3) checkAndAward('渐入佳境');
  if (nextStreak >= 7) checkAndAward('初级书虫');
  if (nextStreak >= 14) checkAndAward('博览群书');
  if (nextStreak >= 30) checkAndAward('嗜书如命');
  if (nextStreak >= 100) checkAndAward('传世书圣');

  const nowIso = new Date().toISOString();

  // 1. Update user document
  await updateDoc(userRef, {
    lastCheckInDate: today,
    streakDays: nextStreak,
    badges: updatedBadges
  });

  // 2. Synchronize user_streaks document
  if (streakSnap.exists()) {
    await updateDoc(streakRef, {
      streakCount: nextStreak,
      lastCheckedIn: today,
      history: arrayUnion(today),
      badges: updatedBadges,
      updatedAt: nowIso
    });
  } else {
    await setDoc(streakRef, {
      id: user.firebaseUid,
      userId: user.firebaseUid,
      username: user.username,
      streakCount: nextStreak,
      lastCheckedIn: today,
      history: [today],
      badges: updatedBadges,
      updatedAt: nowIso
    });
  }

  const congratsMsg = newBadgesAwarded.length > 0 
    ? `打卡成功！已连续打卡 ${nextStreak} 天！🎉\n解锁新成就勋章：【${newBadgesAwarded.join('、')}】！`
    : `打卡成功！已连续打卡 ${nextStreak} 天！🎉`;

  return {
    success: true,
    message: congratsMsg,
    streakDays: nextStreak,
    badges: updatedBadges,
    newBadgesAwarded
  };
}
