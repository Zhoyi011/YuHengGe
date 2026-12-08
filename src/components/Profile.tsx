import React, { useState, useEffect } from 'react';
import * as supabaseDb from '../lib/supabaseDb';
import { AppUser, Post, Follow, AuthorApplication, UserStreak } from '../types';
import { User, BookOpen, Clock, Edit2, Heart, PenTool, X, Loader2, Sparkles, Cloud, CheckCircle, AlertCircle, BarChart3, Flame, Award, Check, ArrowLeft, Settings as SettingsIcon } from 'lucide-react';
import ImageWrapper from './ImageWrapper';
import AuthorReportSection from './AuthorReportSection';
import { AuthorNoteCard } from './AuthorNoteCard';
import type { SettingsSectionKey } from './Settings';
import { getAuthorTagMeta } from '../utils/ageCompliance';
import { performDailyCheckIn, getLocalDateString } from '../utils/checkInHelper';
import { getDriveAccessToken, connectGoogleDrive, searchOrCreateFolder, backupPostToDrive } from '../utils/googleDrive';
import { motion, AnimatePresence } from 'motion/react';
import ConfirmModal from './ConfirmModal';
import { showAppToast } from '../utils/toast';
import { DEFAULT_AVATAR_FALLBACK_URL, getDisplayImageUrl } from '../utils/imageUtils';
import { useOverlayBackHandler } from '../utils/backNavigation';
import {
  getCachedAuthorAllPosts,
  getCachedAuthorApplication,
  getCachedAuthorsDirectory,
  getCachedFollowRelations,
  getCachedOwnerInfo,
  getCachedUserProfilesByIds,
  getCachedUserStreak,
  setCachedAuthorApplication,
} from '../utils/dataCache';

interface ProfileProps {
  user: AppUser | null;
  onNavigate: (route: string) => void;
  onSelectPost: (postId: string) => void;
  onEditPost: (postId: string) => void;
  onSelectAuthor?: (authorId: string) => void;
  onBack?: () => void;
  onOpenSettings?: (section?: SettingsSectionKey) => void;
}

export default function Profile({ user, onNavigate, onSelectPost, onEditPost, onSelectAuthor, onBack, onOpenSettings }: ProfileProps) {
  const [myPosts, setMyPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [followersCount, setFollowersCount] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [followersList, setFollowersList] = useState<Follow[]>([]);
  const [followingList, setFollowingList] = useState<Follow[]>([]);
  const [profilesMap, setProfilesMap] = useState<Record<string, { username: string; avatar: string }>>({});
  const [showFollowersModal, setShowFollowersModal] = useState(false);
  const [showFollowingModal, setShowFollowingModal] = useState(false);
  const [showReports, setShowReports] = useState(false);

  // Google Drive Backup integration states
  const [driveToken, setDriveToken] = useState<string | null>(getDriveAccessToken());
  const [backingUpAll, setBackingUpAll] = useState(false);
  const [backupIndex, setBackupIndex] = useState(0);
  const [backupMessage, setBackupMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);

  useEffect(() => {
    setDriveToken(getDriveAccessToken());
  }, []);

  // Streak and check-in state
  const [streakInfo, setStreakInfo] = useState<UserStreak | null>(null);
  const [isCheckingIn, setIsCheckingIn] = useState(false);

  useEffect(() => {
    const uid = user?.uid;
    if (!uid) {
      setStreakInfo(null);
      return;
    }
    let cancelled = false;
    getCachedUserStreak(uid)
      .then((streak) => {
        if (!cancelled) {
          setStreakInfo(streak);
        }
      })
      .catch((err) => {
        console.warn("Failed to load user streak in Profile:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  const handleCheckIn = async () => {
    if (!user) return;
    setIsCheckingIn(true);
    try {
      const res = await performDailyCheckIn(user);
      const updatedStreak = await getCachedUserStreak(user.uid);
      setStreakInfo(updatedStreak);
      showAppToast(res.message, "success");
    } catch (err: any) {
      showAppToast("打卡失败: " + (err?.message || "网络异常"), "error");
    } finally {
      setIsCheckingIn(false);
    }
  };

  // Author application states
  const [application, setApplication] = useState<AuthorApplication | null>(null);
  const [loadingApp, setLoadingApp] = useState(true);
  const [showApplyModal, setShowApplyModal] = useState(false);
  const [applyBio, setApplyBio] = useState(''); // 申请理由
  const [applySample, setApplySample] = useState(''); // 创作简介
  const [isSubmittingApp, setIsSubmittingApp] = useState(false);

  useOverlayBackHandler(showReports, () => setShowReports(false), { closeOnEscape: true });
  useOverlayBackHandler(showFollowersModal, () => setShowFollowersModal(false), { closeOnEscape: true });
  useOverlayBackHandler(showFollowingModal, () => setShowFollowingModal(false), { closeOnEscape: true });
  useOverlayBackHandler(showApplyModal, () => setShowApplyModal(false), { closeOnEscape: true });

  // Load author application status from cache (only needed for readers)
  useEffect(() => {
    const uid = user?.uid;
    if (!uid || user?.role !== 'reader') {
      setLoadingApp(false);
      return;
    }
    let cancelled = false;
    setLoadingApp(true);
    getCachedAuthorApplication(uid)
      .then((app) => {
        if (!cancelled) {
          setApplication(app);
        }
      })
      .catch((error) => {
        console.error("Failed to load author application:", error);
      })
      .finally(() => {
        if (!cancelled) setLoadingApp(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.uid, user?.role]);

  const handleApplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!applyBio.trim()) {
      showAppToast("请输入申请理由", "warning");
      return;
    }
    setIsSubmittingApp(true);
    try {
      const now = new Date().toISOString();
      const payload: AuthorApplication = {
        id: user.uid,
        userId: user.uid,
        username: user.username,
        email: user.email,
        bio: applyBio,
        sampleContent: applySample,
        status: 'pending',
        createdAt: now,
      };

      const saved = await supabaseDb.submitAuthorApplication(payload);
      setApplication(saved);
      setCachedAuthorApplication(user.uid, saved);

      // Notify owners using cached directory / owner lookup
      try {
        const authorsDir = await getCachedAuthorsDirectory();
        const ownerIds = authorsDir.filter((u) => u.role === 'owner').map((u) => u.uid);
        if (ownerIds.length === 0) {
          const ownerInfo = await getCachedOwnerInfo();
          if (ownerInfo?.uid) ownerIds.push(ownerInfo.uid);
        }
        if (ownerIds.length > 0) {
          await supabaseDb.createNotificationsBulk(
            ownerIds.map((ownerId) => ({
              recipientId: ownerId,
              senderId: user.uid,
              senderName: user.username,
              senderAvatar: user.avatar || '',
              type: 'system' as const,
              title: '收到新的作者入驻申请 📝',
              body: `用户「${user.username}」申请成为作者，理由：${applyBio}`,
              read: false,
              createdAt: now,
            }))
          );
        }
      } catch (notifyErr) {
        console.warn("Failed to notify owners of author application:", notifyErr);
      }

      showAppToast("申请提交成功！站长将会在24小时内为您审核。", "success");
      setShowApplyModal(false);
    } catch (err: any) {
      console.error("Failed to submit application:", err);
      showAppToast("申请提交失败: " + err.message, "error");
    } finally {
      setIsSubmittingApp(false);
    }
  };

  useEffect(() => {
    const uid = user?.uid;
    if (!uid) {
      setMyPosts([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    getCachedAuthorAllPosts(uid)
      .then((loaded) => {
        if (!cancelled) {
          setMyPosts(loaded);
        }
      })
      .catch((error) => {
        console.warn("Failed to load user posts:", error);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  const handleConnectDrive = async () => {
    try {
      const token = await connectGoogleDrive();
      setDriveToken(token);
      setBackupMessage({
        type: 'success',
        text: '🎉 Google Drive 授权连接成功！已获取云端备份许可。'
      });
      setTimeout(() => setBackupMessage(null), 3000);
    } catch (err: any) {
      setBackupMessage({
        type: 'error',
        text: `授权连接失败: ${err.message || err}`
      });
      setTimeout(() => setBackupMessage(null), 4500);
    }
  };

  const handleDisconnectDrive = () => {
    setShowDisconnectConfirm(true);
  };

  const confirmDisconnectDrive = () => {
    setShowDisconnectConfirm(false);
    import('../utils/googleDrive').then((module) => {
      module.setDriveAccessToken(null);
      setDriveToken(null);
      setBackupMessage({
        type: 'success',
        text: '已成功断开 Google Drive 连接。'
      });
      setTimeout(() => setBackupMessage(null), 3000);
    });
  };

  const handleBackupAll = async () => {
    if (!driveToken || myPosts.length === 0 || backingUpAll) return;
    
    setBackingUpAll(true);
    setBackupIndex(0);
    try {
      const folderId = await searchOrCreateFolder(driveToken);
      
      for (let i = 0; i < myPosts.length; i++) {
        setBackupIndex(i + 1);
        await backupPostToDrive(driveToken, myPosts[i], folderId);
      }
      
      setBackupMessage({
        type: 'success',
        text: `🎉 全盘备份成功！共备份了 ${myPosts.length} 篇作品至 Google Drive 专属备份文件夹！`
      });
    } catch (err: any) {
      console.error("Batch backup failed:", err);
      if (err?.message?.includes('授权失效') || err?.status === 401) {
        setDriveToken(null);
        setBackupMessage({
          type: 'error',
          text: 'Google Drive 授权已失效，请重新连接后重试。'
        });
      } else {
        setBackupMessage({
          type: 'error',
          text: `全盘备份失败: ${err.message || err}`
        });
      }
    } finally {
      setBackingUpAll(false);
      setTimeout(() => setBackupMessage(null), 5000);
    }
  };

  useEffect(() => {
    const uid = user?.uid;
    if (!uid) return;
    let cancelled = false;

    getCachedFollowRelations(uid)
      .then(({ followers, following }) => {
        if (cancelled) return;
        setFollowersCount(followers.length);
        setFollowersList(followers);
        setFollowingCount(following.length);
        setFollowingList(following);
      })
      .catch((err) => {
        console.error("Failed to fetch follow relations:", err);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  // Dynamically fetch and cache target users profiles only when followers/following modal is opened
  useEffect(() => {
    if (!showFollowersModal && !showFollowingModal) return;

    const idsToFetch = new Set<string>();
    followersList.forEach(f => { if (f.followerId) idsToFetch.add(f.followerId); });
    followingList.forEach(f => { if (f.followingId) idsToFetch.add(f.followingId); });

    const newIds = Array.from(idsToFetch).filter(id => !profilesMap[id]);
    if (newIds.length === 0) return;

    let cancelled = false;
    getCachedUserProfilesByIds(newIds)
      .then((newProfiles) => {
        if (!cancelled && Object.keys(newProfiles).length > 0) {
          setProfilesMap(prev => ({ ...prev, ...newProfiles }));
        }
      })
      .catch((err) => {
        console.error("Failed to batch fetch user profiles for follows list:", err);
      });

    return () => {
      cancelled = true;
    };
  }, [showFollowersModal, showFollowingModal, followersList, followingList]);

  if (!user) {
    return (
      <div className="max-w-xl mx-auto mt-20 p-8 text-center bg-white rounded-2xl border border-gray-100 shadow-sm">
        <h3 className="text-lg font-bold text-gray-900 font-display">未登录账户</h3>
        <p className="text-gray-500 mt-2 text-sm">请先登录或注册以查看您的个人主页。</p>
        <button
          onClick={() => onNavigate('login')}
          className="mt-6 px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-semibold hover:bg-indigo-500 transition-colors shadow-sm"
        >
          立即登录
        </button>
      </div>
    );
  }

  const publishedCount = myPosts.filter(p => p.status === 'published').length;
  const draftCount = myPosts.filter(p => p.status === 'draft').length;
  const totalReceivedLikes = myPosts.reduce((acc, p) => acc + (p.likes || 0), 0);

  if (showReports) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className="max-w-4xl mx-auto px-3 sm:px-6 py-5 sm:py-8 text-left bg-white rounded-2xl sm:rounded-3xl border border-gray-150 p-4 sm:p-10 shadow-sm"
      >
        <AuthorReportSection user={user} onBack={() => setShowReports(false)} />
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-4xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-5 sm:space-y-7 text-left"
    >
      {/* Top-left step-by-step back navigation */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => (onBack ? onBack() : onNavigate('home'))}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-gray-100 text-gray-600 hover:text-gray-900 hover:bg-gray-50 transition-colors shadow-xs text-xs font-bold cursor-pointer"
          title="返回上一页"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>返回上一页</span>
        </button>
      </div>

      {/* User info card */}
      {(() => {
        const isOwner = user.role === 'owner' || user.email === 'zhoyilee@gmail.com';
        const isAuthor = user.role === 'author';
        const authorLevel = user.level || 'normal';

        let cardClass = "bg-white rounded-3xl border border-gray-100 p-6 sm:p-10 shadow-sm flex flex-col md:flex-row items-center gap-6 sm:gap-8 relative overflow-hidden w-full text-left";
        let nameClass = "font-display font-bold text-gray-900 text-2xl sm:text-3xl leading-none";
        let textClass = "text-gray-500 text-xs sm:text-sm font-medium flex items-center justify-center md:justify-start gap-1";
        let metaClass = "text-gray-400 text-xs flex items-center justify-center md:justify-start gap-3";
        let ringClass = "h-24 w-24 sm:h-28 sm:w-28 rounded-full object-cover border-4 border-indigo-50 shadow-md shrink-0 ring-4 ring-indigo-50";
        let statsClass = "grid grid-cols-3 divide-x divide-gray-100 bg-gray-50/50 rounded-2xl border border-gray-100 p-4 shrink-0 w-full md:w-auto text-center";
        let statsNumClass = "block font-display text-lg font-bold text-gray-900";
        let statsLabelClass = "text-[10px] text-gray-500";
        let levelBadge = null;
        let sparklesElement = null;
        let bioBanner = null;

        if (isOwner) {
          cardClass = "bg-gradient-to-br from-zinc-950 via-purple-950/90 to-zinc-900 rounded-3xl border-2 border-purple-550/80 p-6 sm:p-10 shadow-[0_20px_50px_rgba(168,85,247,0.25)] flex flex-col md:flex-row items-center gap-6 sm:gap-8 relative overflow-hidden w-full text-white text-left";
          nameClass = "font-display font-black text-transparent bg-clip-text bg-gradient-to-r from-purple-400 via-pink-400 to-indigo-300 text-2xl sm:text-3xl leading-none tracking-tight";
          textClass = "text-purple-200/80 text-xs sm:text-sm font-medium flex items-center justify-center md:justify-start gap-1";
          metaClass = "text-purple-300/65 text-xs flex items-center justify-center md:justify-start gap-3";
          ringClass = "h-24 w-24 sm:h-28 sm:w-28 rounded-full object-cover border-4 border-purple-500/30 shadow-md shrink-0 ring-4 ring-purple-500 ring-offset-2 ring-offset-zinc-950";
          statsClass = "grid grid-cols-3 divide-x divide-purple-500/10 bg-zinc-900/85 rounded-2xl border border-purple-500/20 p-4 shrink-0 w-full md:w-auto text-center";
          statsNumClass = "block font-display text-lg font-extrabold text-purple-300";
          statsLabelClass = "text-[10px] text-purple-200/60";
          levelBadge = (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-600 text-white shadow-xs">
              👑 站长 / 平台主理人
            </span>
          );
          bioBanner = (
            <div className="text-[10px] sm:text-[11px] bg-purple-900/40 text-purple-200 font-semibold px-3 py-1.5 rounded-xl border border-purple-500/20 mt-1 max-w-md">
              🔮 站长：平台创办人兼全网最高管理员。统筹全站，真诚为您提供最好的阅读体验。
            </div>
          );
          sparklesElement = (
            <>
              <div className="absolute top-0 right-0 h-44 w-44 bg-gradient-to-br from-purple-550/15 to-transparent rounded-full -mr-16 -mt-16 pointer-events-none"></div>
              <Sparkles className="absolute h-6 w-6 text-purple-400/30 top-6 right-8 animate-pulse pointer-events-none" />
            </>
          );
        } else if (isAuthor) {
          if (authorLevel === 'vip') {
            cardClass = "bg-gradient-to-br from-amber-100/45 via-white to-orange-50/35 rounded-3xl border-2 border-amber-300 p-6 sm:p-10 shadow-[0_15px_35px_rgba(245,158,11,0.12)] flex flex-col md:flex-row items-center gap-6 sm:gap-8 relative overflow-hidden w-full text-left";
            nameClass = "font-display font-black text-transparent bg-clip-text bg-gradient-to-r from-amber-550 via-amber-700 to-rose-600 text-2xl sm:text-3xl leading-none tracking-tight";
            textClass = "text-amber-850/90 text-xs sm:text-sm font-medium flex items-center justify-center md:justify-start gap-1";
            metaClass = "text-amber-600/70 text-xs flex items-center justify-center md:justify-start gap-3";
            ringClass = "h-24 w-24 sm:h-28 sm:w-28 rounded-full object-cover border-4 border-white shadow-md shrink-0 ring-4 ring-amber-400 ring-offset-2 ring-offset-amber-50 animate-pulse";
            statsClass = "grid grid-cols-3 divide-x divide-amber-200/40 bg-gradient-to-br from-amber-50/70 to-orange-50/40 rounded-2xl border border-amber-100 p-4 shrink-0 w-full md:w-auto text-center shadow-2xs";
            statsNumClass = "block font-display text-lg font-black text-amber-800";
            statsLabelClass = "text-[10px] text-amber-600/80";
            levelBadge = (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black bg-gradient-to-r from-amber-500 to-rose-500 text-white shadow-md border border-amber-400/30 animate-bounce">
                👑 特邀作者 (VIP Guest)
              </span>
            );
            bioBanner = (
              <div className="text-[10px] sm:text-[11px] bg-amber-50/70 text-amber-800 font-semibold px-3 py-1.5 rounded-xl border border-amber-100 mt-1 max-w-md">
                🏆 特邀专栏：平台重磅特邀常驻名家，享有最高层级置顶与深度专栏特权。
              </div>
            );
            sparklesElement = (
              <>
                <div className="absolute top-0 right-0 h-40 w-40 bg-gradient-to-br from-amber-200/30 to-transparent rounded-full -mr-16 -mt-16 pointer-events-none"></div>
                <Sparkles className="absolute h-5 w-5 text-amber-500/50 top-6 right-8 animate-pulse pointer-events-none" />
                <Sparkles className="absolute h-4 w-4 text-orange-400/40 bottom-6 right-1/4 animate-pulse pointer-events-none" />
              </>
            );
          } else if (authorLevel === 'signed') {
            cardClass = "bg-gradient-to-br from-emerald-50/60 via-white to-emerald-50/10 rounded-3xl border-2 border-emerald-250 p-6 sm:p-10 shadow-[0_8px_30px_rgba(16,185,129,0.06)] flex flex-col md:flex-row items-center gap-6 sm:gap-8 relative overflow-hidden w-full text-left";
            nameClass = "font-display font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-emerald-600 via-teal-700 to-emerald-950 text-2xl sm:text-3xl leading-none";
            textClass = "text-emerald-800/80 text-xs sm:text-sm font-medium flex items-center justify-center md:justify-start gap-1";
            metaClass = "text-emerald-600/60 text-xs flex items-center justify-center md:justify-start gap-3";
            ringClass = "h-24 w-24 sm:h-28 sm:w-28 rounded-full object-cover border-4 border-white shadow-md shrink-0 ring-4 ring-emerald-300";
            statsClass = "grid grid-cols-3 divide-x divide-emerald-100 bg-emerald-50/40 rounded-2xl border border-emerald-100/60 p-4 shrink-0 w-full md:w-auto text-center";
            statsNumClass = "block font-display text-lg font-bold text-emerald-800";
            statsLabelClass = "text-[10px] text-emerald-600";
            levelBadge = (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-bold bg-emerald-600 text-white shadow-xs">
                ✒️ 签约作者 (Signed)
              </span>
            );
            bioBanner = (
              <div className="text-[10px] sm:text-[11px] bg-emerald-50/70 text-emerald-850 font-semibold px-3 py-1.5 rounded-xl border border-emerald-100 mt-1 max-w-md">
                ⭐️ 签约作家：平台官方认证深度签约创作者，享有定时发布等创作特权。
              </div>
            );
            sparklesElement = (
              <div className="absolute top-0 right-0 h-40 w-40 bg-gradient-to-br from-emerald-100/30 to-transparent rounded-full -mr-16 -mt-16 pointer-events-none"></div>
            );
          } else {
            cardClass = "bg-gradient-to-br from-indigo-50/50 via-white to-sky-50/30 rounded-3xl border border-indigo-100/80 p-6 sm:p-10 shadow-[0_4px_20px_rgba(99,102,241,0.02)] flex flex-col md:flex-row items-center gap-6 sm:gap-8 relative overflow-hidden w-full text-left";
            nameClass = "font-display font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-indigo-600 to-sky-850 text-2xl sm:text-3xl leading-none";
            textClass = "text-indigo-800/70 text-xs sm:text-sm font-medium flex items-center justify-center md:justify-start gap-1";
            metaClass = "text-indigo-400 text-xs flex items-center justify-center md:justify-start gap-3";
            ringClass = "h-24 w-24 sm:h-28 sm:w-28 rounded-full object-cover border-4 border-white shadow-md shrink-0 ring-4 ring-indigo-150";
            statsClass = "grid grid-cols-3 divide-x divide-indigo-100 bg-indigo-50/20 rounded-2xl border border-indigo-100/40 p-4 shrink-0 w-full md:w-auto text-center";
            statsNumClass = "block font-display text-lg font-bold text-indigo-700";
            statsLabelClass = "text-[10px] text-indigo-500";
            levelBadge = (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-100/60 shadow-2xs">
                📖 普通作者
              </span>
            );
            bioBanner = (
              <div className="text-[10px] sm:text-[11px] bg-indigo-50/50 text-indigo-700 font-semibold px-3 py-1.5 rounded-xl border border-indigo-100/50 mt-1 max-w-md">
                ✒️ 普通作者：已开启专属阅读专栏创作权限，产出精品优质原创短文。
              </div>
            );
            sparklesElement = (
              <div className="absolute top-0 right-0 h-40 w-40 bg-gradient-to-br from-indigo-100/20 to-transparent rounded-full -mr-16 -mt-16 pointer-events-none"></div>
            );
          }
        } else {
          levelBadge = (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-bold bg-gray-100 text-gray-700 border border-gray-200">
              尊享读者
            </span>
          );
          sparklesElement = (
            <div className="absolute top-0 right-0 h-40 w-40 bg-gradient-to-br from-gray-100 to-transparent rounded-full -mr-16 -mt-16 pointer-events-none opacity-40"></div>
          );
        }

        return (
          <div className={cardClass}>
            {sparklesElement}

            <img
              src={getDisplayImageUrl(user.avatar, {
                fallback: DEFAULT_AVATAR_FALLBACK_URL,
                width: 240,
                height: 240,
                crop: 'fill',
                quality: 'auto:good',
              })}
              alt={user.username}
              className={ringClass}
              referrerPolicy="no-referrer"
            />

            <div className="space-y-3 text-center md:text-left flex-grow">
              <div className="flex flex-col sm:flex-row items-center gap-2 sm:gap-3 justify-center md:justify-start flex-wrap">
                <h2 className={nameClass}>
                  {user.username}
                </h2>
                {levelBadge}
                {(isAuthor || isOwner) && (() => {
                  const tagMeta = getAuthorTagMeta(user.authorTag);
                  return (
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold ${tagMeta.badgeClass}`}
                      title={tagMeta.description}
                    >
                      {tagMeta.label}
                    </span>
                  );
                })()}
              </div>

              <p className={textClass}>
                <User className="h-4 w-4 shrink-0 opacity-70" />
                <span>邮箱: {user.email}</span>
              </p>

              <p className={metaClass}>
                <span className="flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5 shrink-0" />
                  加入于: {new Date(user.createdAt).toLocaleDateString()}
                </span>
              </p>

              {bioBanner}

              <div className="flex flex-wrap items-center justify-center md:justify-start gap-4 text-xs font-semibold pt-1">
                <button
                  type="button"
                  onClick={() => setShowFollowingModal(true)}
                  className={`flex items-center gap-1 border px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                    isOwner 
                      ? 'text-purple-200 bg-purple-900/40 border-purple-800/50 hover:bg-purple-900/65' 
                      : 'text-gray-600 bg-gray-50 border-gray-100 hover:bg-gray-100'
                  }`}
                >
                  <span className={`${isOwner ? 'text-purple-300' : 'text-indigo-600'} font-bold font-display`}>{followingCount}</span>
                  <span className={`${isOwner ? 'text-purple-300/60' : 'text-gray-400'} font-medium`}>关注中</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowFollowersModal(true)}
                  className={`flex items-center gap-1 border px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                    isOwner 
                      ? 'text-purple-200 bg-purple-900/40 border-purple-800/50 hover:bg-purple-900/65' 
                      : 'text-gray-600 bg-gray-50 border-gray-100 hover:bg-gray-100'
                  }`}
                >
                  <span className={`${isOwner ? 'text-purple-300' : 'text-indigo-600'} font-bold font-display`}>{followersCount}</span>
                  <span className={`${isOwner ? 'text-purple-300/60' : 'text-gray-400'} font-medium`}>粉丝</span>
                </button>
              </div>
            </div>

            {/* Stats card banner */}
            <div className={statsClass}>
              <div className="px-3">
                <span className={statsNumClass}>{publishedCount}</span>
                <span className={statsLabelClass}>已发文章</span>
              </div>
              <div className="px-3">
                <span className={statsNumClass}>{draftCount}</span>
                <span className={statsLabelClass}>保存草稿</span>
              </div>
              <div className="px-3">
                <span className={statsNumClass}>{totalReceivedLikes}</span>
                <span className={statsLabelClass}>获赞总计</span>
              </div>
            </div>

            {/* Monthly Reports & Reader Demographics button */}
            {(isAuthor || isOwner) && (
              <button
                onClick={() => setShowReports(true)}
                className={`w-full mt-4 py-2 px-4 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer border ${
                  isOwner
                    ? 'bg-purple-950/40 border-purple-800 text-purple-200 hover:bg-purple-900/60'
                    : 'bg-indigo-50 border-indigo-100 text-indigo-700 hover:bg-indigo-100/70 shadow-3xs'
                }`}
              >
                <BarChart3 className="h-4 w-4" />
                <span>查看月度创作者数据周报 & 读者画像 📊</span>
              </button>
            )}
          </div>
        );
      })()}

      {/* Creator Note & Classification Preview Card */}
      {(user.role === 'author' || user.role === 'owner') && (
        <div className="bg-white rounded-3xl border border-gray-100 p-5 sm:p-6 shadow-xs space-y-3.5 text-left">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-600" />
              <h3 className="font-display font-bold text-gray-900 text-sm">
                作者展示卡片 · 主页预览
              </h3>
            </div>
            <button
              type="button"
              onClick={() => (onOpenSettings ? onOpenSettings('creator') : onNavigate('settings'))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200/80 text-xs font-bold transition-colors cursor-pointer"
            >
              <SettingsIcon className="h-3.5 w-3.5" />
              <span>编辑作者的话与卡片样式</span>
            </button>
          </div>
          <AuthorNoteCard
            compact
            authorName={user.username}
            authorTag={user.authorTag}
            authorSchedule={user.authorSchedule}
            updatePlan={user.updatePlan}
            theme={user.authorNoteTheme}
            emptyFallback="您尚未填写作者的话与更新频率，点击右上角即可前往创作者名片设置完善。"
          />
        </div>
      )}

      {/* 连续阅读打卡与成就荣誉勋章展示 */}
      {(() => {
        const todayStr = getLocalDateString(0);
        const isTodayCheckedIn = Boolean(
          streakInfo?.lastCheckedIn === todayStr ||
          user?.lastCheckInDate === todayStr ||
          streakInfo?.history?.includes(todayStr)
        );
        const currentStreak = streakInfo?.streakCount ?? user?.streakDays ?? 0;
        const allBadges = Array.from(new Set([...(streakInfo?.badges || []), ...(user?.badges || [])]));

        return (
          <div className="bg-white rounded-3xl border border-gray-100 p-6 sm:p-8 shadow-xs space-y-5 text-left">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-rose-50 text-rose-600 rounded-2xl">
                  <Flame className="h-6 w-6 animate-pulse text-rose-500" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-gray-900 text-base sm:text-lg">
                    连续阅读打卡与成就实绩 🔥
                  </h3>
                  <p className="text-xs text-gray-500">
                    每日打卡累计阅读时长与天数，解锁全站专属荣誉称号
                  </p>
                </div>
              </div>

              <button
                onClick={handleCheckIn}
                disabled={isCheckingIn || isTodayCheckedIn}
                className={`px-5 py-2.5 rounded-xl text-xs font-black tracking-wide shadow-sm hover:shadow transition-all shrink-0 cursor-pointer ${
                  isTodayCheckedIn
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-not-allowed'
                    : 'bg-gradient-to-r from-rose-500 to-amber-500 text-white hover:opacity-90'
                }`}
              >
                {isCheckingIn ? (
                  <div className="flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    打卡中...
                  </div>
                ) : isTodayCheckedIn ? (
                  '✨ 今日已完成打卡'
                ) : (
                  '🚀 立即今日打卡'
                )}
              </button>
            </div>

            {/* 7-day progress indicator */}
            <div className="grid grid-cols-4 sm:grid-cols-7 gap-2 sm:gap-3 py-2">
              {[...Array(7)].map((_, i) => {
                const dayNum = i + 1;
                const isCompleted = currentStreak >= dayNum;
                return (
                  <div
                    key={i}
                    className={`flex flex-col items-center justify-center p-3 rounded-2xl border transition-all ${
                      isCompleted
                        ? 'bg-rose-50/60 border-rose-200 text-rose-600 shadow-3xs'
                        : 'bg-gray-50/70 border-gray-150 text-gray-400'
                    }`}
                  >
                    <span className="text-[10px] font-sans font-bold uppercase">DAY {dayNum}</span>
                    <div className="h-7 w-7 rounded-full flex items-center justify-center mt-1.5 bg-white border border-gray-150">
                      {isCompleted ? (
                        <Check className="h-4 w-4 text-rose-500 font-black" />
                      ) : (
                        <Clock className="h-3.5 w-3.5 text-gray-300" />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Badges showcase */}
            <div className="bg-gray-50/70 rounded-2xl p-4 border border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-gray-400 uppercase font-sans tracking-wider block">
                  连续打卡记录
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-black text-rose-600 font-mono">{currentStreak}</span>
                  <span className="text-xs text-gray-600 font-medium">天连续打卡里程碑</span>
                </div>
              </div>

              <div className="space-y-1.5 flex-1 max-w-md">
                <span className="text-[10px] font-bold text-gray-400 uppercase font-sans tracking-wider block">
                  已佩戴荣誉成就勋章 ({allBadges.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {allBadges.length > 0 ? (
                    allBadges.map(badge => (
                      <span
                        key={badge}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-black bg-rose-100/90 text-rose-800 border border-rose-200 shadow-3xs"
                      >
                        <Award className="h-3.5 w-3.5 text-rose-600" />
                        {badge}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-gray-400 italic">
                      暂无勋章，每日坚持阅读并打卡即可解锁！
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {user.role === 'reader' && (
        <div className="bg-gradient-to-r from-indigo-50/50 to-purple-50/25 rounded-3xl border border-indigo-100/60 p-6 sm:p-8 space-y-4 text-left shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <h3 className="font-display font-bold text-gray-900 text-base sm:text-lg flex items-center gap-2">
                <PenTool className="h-5 w-5 text-indigo-600 animate-pulse" />
                申请成为专栏作者 🖋️
              </h3>
              <p className="text-xs text-gray-600 leading-relaxed max-w-2xl font-sans">
                开启您的创作之旅！审核通过成为本站签约作者后，即可解锁完备的创作者全套套件：撰写博文发布、文章定时发布、全自由的封面图片裁剪上传和精美的专属个人展台。
              </p>
            </div>
            
            {!application && (
              <button
                onClick={() => {
                  setApplyBio('');
                  setApplySample('');
                  setShowApplyModal(true);
                }}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-semibold shadow-sm transition-all hover:scale-102 cursor-pointer shrink-0"
              >
                立即提交申请
              </button>
            )}
          </div>

          {application && application.status === 'pending' && (
            <div className="bg-amber-50/70 border border-amber-200/50 rounded-2xl p-4 space-y-2 font-sans">
              <p className="text-xs font-bold text-amber-800 flex items-center gap-1.5">
                <Clock className="h-4 w-4 animate-pulse" />
                您的专栏作者申请正在审批中 (待站长处理) ⏳
              </p>
              <div className="text-xs text-gray-600 space-y-1 bg-white/50 p-3 rounded-xl border border-amber-100/30">
                <p><span className="font-bold text-gray-800">申请理由（原因）：</span>{application.bio}</p>
                {application.sampleContent && <p><span className="font-bold text-gray-800">创作代表作/简介：</span>{application.sampleContent}</p>}
                <p className="text-[10px] text-gray-400 font-mono mt-1">提交日期：{new Date(application.createdAt).toLocaleString()}</p>
              </div>
            </div>
          )}

          {application && application.status === 'rejected' && (
            <div className="bg-rose-50/70 border border-rose-200/50 rounded-2xl p-4 space-y-3 font-sans">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-bold text-rose-800 flex items-center gap-1.5">
                  <X className="h-4 w-4 shrink-0" />
                  您的申请未通过审批 📨
                </p>
                <button
                  onClick={() => {
                    setApplyBio(application.bio || '');
                    setApplySample(application.sampleContent || '');
                    setShowApplyModal(true);
                  }}
                  className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[10px] font-bold transition-all cursor-pointer shadow-sm hover:scale-102"
                >
                  修改申请并重新提交
                </button>
              </div>
              <div className="text-xs text-gray-600 space-y-1">
                <div className="bg-white/80 p-3 rounded-xl border border-rose-100/30 text-xs text-rose-950 leading-relaxed">
                  <span className="font-bold text-rose-900 block mb-1">站长拒绝原因：</span>
                  {(application as any).rejectReason || '未提供具体拒绝原因'}
                </div>
                <p className="text-[10px] text-gray-400 font-mono mt-1">处理日期：{new Date(application.createdAt).toLocaleString()}</p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Google Drive Backup Panel for Authors/Owners */}
      {(user.role === 'author' || user.role === 'owner') && (
        <div className="bg-gradient-to-r from-indigo-50/20 via-white to-blue-50/10 rounded-3xl border border-gray-150 p-6 space-y-4 shadow-3xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="p-3 bg-indigo-50/85 text-indigo-600 rounded-2xl shrink-0">
                <Cloud className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display font-bold text-gray-900 text-base flex items-center gap-2">
                  <span>Google Drive 自动备份管理</span>
                  {driveToken ? (
                    <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 text-[10px] font-black px-2 py-0.5 rounded-full border border-emerald-100">
                      ● 已授权连接
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 bg-gray-50 text-gray-400 text-[10px] font-bold px-2 py-0.5 rounded-full border border-gray-100">
                      未连接
                    </span>
                  )}
                </h3>
                <p className="text-xs text-gray-500 font-medium leading-relaxed max-w-2xl font-sans">
                  作为创作者，您可以轻松连接您的个人 Google Drive 云盘。一键安全备份全站所有个人的作品草稿和发布稿件为精美的 Markdown 格式，防止任何本地及设备故障导致内容丢失。
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 sm:self-center shrink-0">
              {!driveToken ? (
                <button
                  type="button"
                  onClick={handleConnectDrive}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <Cloud className="h-4 w-4" />
                  连接 Google Drive
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={backingUpAll || myPosts.length === 0}
                    onClick={handleBackupAll}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold shadow-sm transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {backingUpAll ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>正在备份 ({backupIndex}/{myPosts.length})...</span>
                      </>
                    ) : (
                      <>
                        <Cloud className="h-4 w-4" />
                        <span>一键备份全部作品 ({myPosts.length}篇)</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={backingUpAll}
                    onClick={handleDisconnectDrive}
                    className="px-3 py-2 border border-gray-200 hover:border-gray-300 bg-white text-gray-500 hover:text-gray-700 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-50"
                  >
                    断开连接
                  </button>
                </>
              )}
            </div>
          </div>

          {backupMessage && (
            <div className={`p-4 rounded-2xl flex items-start gap-2.5 text-xs font-semibold leading-normal ${
              backupMessage.type === 'success' 
                ? 'bg-emerald-50 border border-emerald-100/60 text-emerald-800' 
                : 'bg-rose-50 border border-rose-100/60 text-rose-800'
            }`}>
              {backupMessage.type === 'success' ? (
                <CheckCircle className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
              )}
              <span>{backupMessage.text}</span>
            </div>
          )}

          {backingUpAll && (
            <div className="space-y-1.5 bg-indigo-50/30 p-4 rounded-2xl border border-indigo-100/30">
              <div className="flex justify-between items-center text-[10px] text-indigo-700 font-extrabold uppercase font-mono">
                <span>云端同步进度 (Google Drive Backup Status)</span>
                <span>{Math.round((backupIndex / myPosts.length) * 100)}%</span>
              </div>
              <div className="w-full bg-indigo-100/50 h-2.5 rounded-full overflow-hidden">
                <div 
                  className="bg-indigo-600 h-full rounded-full transition-all duration-300"
                  style={{ width: `${(backupIndex / myPosts.length) * 100}%` }}
                />
              </div>
              <p className="text-[10px] text-gray-400 font-medium">
                正在上传: 「{myPosts[backupIndex - 1]?.title}」... 请勿关闭页面。
              </p>
            </div>
          )}
        </div>
      )}

      {/* Articles summary list */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display font-bold text-gray-900 text-lg flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-indigo-600" />
            我的创作历史 & 稿件备忘录
          </h3>

          {(user.role === 'author' || user.role === 'owner') && (
            <button
              onClick={() => onNavigate('write')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-indigo-100 hover:border-indigo-200 bg-indigo-50/55 rounded-lg text-xs font-semibold text-indigo-600 transition-all hover:bg-indigo-50"
            >
              <PenTool className="h-3.5 w-3.5" />
              撰写新博文
            </button>
          )}
        </div>

        {loading ? (
          <div className="py-12 flex justify-center items-center">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent"></div>
          </div>
        ) : myPosts.length === 0 ? (
          <div className="text-center py-12 bg-white rounded-2xl border border-gray-100 shadow-sm">
            <p className="text-gray-400 text-xs">您目前还没有任何文章或写作草稿噢。</p>
          </div>
        ) : (
          <div className="space-y-4">
            {myPosts.map((post) => (
              <div
                key={post.id}
                className="bg-white rounded-2xl border border-gray-100 p-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 hover:shadow-xs transition-shadow"
              >
                <div
                  onClick={() => onSelectPost(post.id)}
                  className="flex items-center gap-4 cursor-pointer group flex-grow"
                >
                  <div className="h-12 w-20 rounded-lg overflow-hidden border border-gray-100 shrink-0">
                    <ImageWrapper
                      src={post.coverImage || post.images?.[0] || 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=150&q=80'}
                      alt={post.title}
                      width={150}
                      isR18={post.isR18}
                      blurVariant="compact"
                      enableLightbox={false}
                      className="w-full h-full object-cover object-center"
                      placeholderClassName="w-full h-full"
                    />
                  </div>
                  <div>
                    <h4 className="font-semibold text-gray-900 group-hover:text-indigo-600 transition-colors font-display text-sm leading-snug line-clamp-1 flex items-center gap-1.5">
                      {post.isR18 && (
                        <span className="shrink-0 bg-rose-100 text-rose-700 text-[9px] font-extrabold px-1.5 py-0.5 rounded-md uppercase tracking-wider font-mono">
                          R18
                        </span>
                      )}
                      <span>{post.title}</span>
                    </h4>
                    <p className="text-gray-400 text-[10px] mt-1 flex items-center gap-3">
                      <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold ${post.status === 'published' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                        {post.status === 'published' ? '已公开发表' : '草稿备忘'}
                      </span>
                      <span>更新于 - {new Date(post.updatedAt).toLocaleDateString()}</span>
                      <span className="flex items-center gap-0.5 text-rose-500">
                        <Heart className="h-3 w-3 fill-rose-500" />
                        {post.likes || 0}
                      </span>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                  <button
                    onClick={() => onEditPost(post.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-200 hover:border-gray-300 text-gray-600 bg-white hover:bg-gray-50 transition-all font-semibold text-xs shadow-sm"
                  >
                    <Edit2 className="h-3.5 w-3.5" />
                    修改编辑
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Followers Modal */}
      <AnimatePresence>
      {showFollowersModal && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="fixed inset-0 bg-gray-900/45 backdrop-blur-xs" onClick={() => setShowFollowersModal(false)} />
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="bg-white rounded-t-3xl sm:rounded-3xl border border-gray-100 shadow-xl max-w-md w-full max-h-[82dvh] sm:max-h-[480px] overflow-hidden flex flex-col z-10 relative text-left pb-safe"
          >
            <div className="p-5 border-b border-gray-50 flex items-center justify-between">
              <h3 className="font-display font-bold text-gray-900 text-sm">粉丝列表 ({followersCount})</h3>
              <button
                onClick={() => setShowFollowersModal(false)}
                className="p-1 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-50 transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto divide-y divide-gray-50 flex-1">
              {followersList.length === 0 ? (
                <div className="text-center py-16 text-gray-400 italic text-xs">暂无粉丝关注您</div>
              ) : (
                followersList.map((f) => {
                  const liveProfile = profilesMap[f.followerId] || {
                    username: f.followerName,
                    avatar: f.followerAvatar
                  };
                  return (
                    <div key={f.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <img
                          src={getDisplayImageUrl(liveProfile.avatar, {
                            fallback: DEFAULT_AVATAR_FALLBACK_URL,
                            width: 112,
                            height: 112,
                            crop: 'fill',
                            quality: 'auto:good',
                          })}
                          alt={liveProfile.username}
                          className="h-9 w-9 rounded-full object-cover border border-gray-100"
                          referrerPolicy="no-referrer"
                        />
                        <div>
                          <span className="font-bold text-xs text-gray-900 block">{liveProfile.username}</span>
                          <span className="text-[9px] text-gray-400 font-mono">关注于：{new Date(f.createdAt).toLocaleDateString()}</span>
                        </div>
                      </div>
                    {onSelectAuthor && (
                      <button
                        onClick={() => {
                          setShowFollowersModal(false);
                          onSelectAuthor(f.followerId);
                        }}
                        className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 rounded-lg text-[10px] font-bold transition-all cursor-pointer"
                      >
                        查看
                      </button>
                    )}
                  </div>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Following Modal */}
      <AnimatePresence>
      {showFollowingModal && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="fixed inset-0 bg-gray-900/45 backdrop-blur-xs" onClick={() => setShowFollowingModal(false)} />
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="bg-white rounded-t-3xl sm:rounded-3xl border border-gray-100 shadow-xl max-w-md w-full max-h-[82dvh] sm:max-h-[480px] overflow-hidden flex flex-col z-10 relative text-left pb-safe"
          >
            <div className="p-5 border-b border-gray-50 flex items-center justify-between">
              <h3 className="font-display font-bold text-gray-900 text-sm">关注中的作者 ({followingCount})</h3>
              <button
                onClick={() => setShowFollowingModal(false)}
                className="p-1 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-50 transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto divide-y divide-gray-50 flex-1">
              {followingList.length === 0 ? (
                <div className="text-center py-16 text-gray-400 italic text-xs">暂无关注中的作者</div>
              ) : (
                followingList.map((f) => {
                  const liveProfile = profilesMap[f.followingId] || {
                    username: f.followingName,
                    avatar: f.followingAvatar
                  };
                  return (
                    <div key={f.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <img
                          src={getDisplayImageUrl(liveProfile.avatar, {
                            fallback: DEFAULT_AVATAR_FALLBACK_URL,
                            width: 112,
                            height: 112,
                            crop: 'fill',
                            quality: 'auto:good',
                          })}
                          alt={liveProfile.username}
                          className="h-9 w-9 rounded-full object-cover border border-gray-100"
                          referrerPolicy="no-referrer"
                        />
                        <div>
                          <span className="font-bold text-xs text-gray-900 block">{liveProfile.username}</span>
                          <span className="text-[9px] text-gray-400 font-mono">关注于：{new Date(f.createdAt).toLocaleDateString()}</span>
                        </div>
                      </div>
                      {onSelectAuthor && (
                        <button
                          onClick={() => {
                            setShowFollowingModal(false);
                            onSelectAuthor(f.followingId);
                          }}
                          className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 rounded-lg text-[10px] font-bold transition-all cursor-pointer"
                        >
                          查看
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Author Application Form Modal */}
      <AnimatePresence>
      {showApplyModal && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="fixed inset-0 bg-gray-900/45 backdrop-blur-xs" onClick={() => setShowApplyModal(false)} />
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="bg-white rounded-t-3xl sm:rounded-3xl border border-gray-100 shadow-xl max-w-lg w-full max-h-[90dvh] overflow-hidden flex flex-col z-10 text-left font-sans pb-safe"
          >
            <div className="p-5 border-b border-gray-50 flex items-center justify-between bg-gradient-to-r from-indigo-50/25 to-purple-50/10 shrink-0">
              <div className="flex items-center gap-2">
                <PenTool className="h-5 w-5 text-indigo-600 animate-pulse" />
                <h3 className="font-display font-bold text-gray-900 text-sm">申请入驻签约作者</h3>
              </div>
              <button
                onClick={() => setShowApplyModal(false)}
                className="p-1 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-50 transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleApplySubmit} className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1">
              <div className="space-y-1">
                <label className="block text-xs font-bold text-gray-700">1. 申请理由 / 创作计划 <span className="text-rose-500">*</span></label>
                <span className="text-[10px] text-gray-400 block pb-1">简要阐述您申请开通作者权限的动机和发文计划（如：同人方向、更新频次等）</span>
                <textarea
                  required
                  value={applyBio}
                  onChange={(e) => setApplyBio(e.target.value)}
                  placeholder="例：我计划在专栏发布以《未定事件簿》和《原神》为主的乙女/双向奔赴向同人博文，计划每周至少双更。希望能借此平台和更多同好进行同人创作交流。"
                  rows={4}
                  className="allow-paste w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs text-gray-850 placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 transition-all resize-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-gray-700">2. 个人简介 / 代表作（可选）</label>
                <span className="text-[10px] text-gray-400 block pb-1">提供您的过往代表作品片段、大纲，或者您在其他同人网站的个人主页链接</span>
                <textarea
                  value={applySample}
                  onChange={(e) => setApplySample(e.target.value)}
                  placeholder="例：曾在某站发表过3篇万字完结同人，主打治愈与救赎风格，具有稳定的写作水平。附上简介：主打温暖微甜的双向奔赴..."
                  rows={5}
                  className="allow-paste w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs text-gray-850 placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 transition-all resize-none"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-3 border-t border-gray-50">
                <button
                  type="button"
                  onClick={() => setShowApplyModal(false)}
                  className="px-4 py-2 border border-gray-200 hover:bg-gray-50 text-gray-600 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingApp}
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-400 text-white rounded-xl text-xs font-bold shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  {isSubmittingApp && <Loader2 className="h-3 w-3 animate-spin" />}
                  {isSubmittingApp ? '正在提交...' : '确认并提交申请'}
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      <ConfirmModal
        open={showDisconnectConfirm}
        title="断开 Google Drive 连接"
        description="确定要断开当前 Google Drive 授权连接吗？已备份在云端的文件不会丢失，下次备份时需要重新授权。"
        confirmText="确认断开"
        variant="danger"
        onConfirm={confirmDisconnectDrive}
        onCancel={() => setShowDisconnectConfirm(false)}
      />
    </motion.div>
  );
}
