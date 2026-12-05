import React, { useState, useEffect } from 'react';
import * as supabaseDb from '../lib/supabaseDb';
import { AppUser, Post, Follow, Series } from '../types';
import { ArrowLeft, User, Calendar, BookOpen, Clock, Shield, Heart, Eye, MessageSquare, Loader2, Bookmark, CheckCircle2, X, Sparkles, Trash2, Layers, AlertTriangle, ShieldAlert, Check, ChevronRight, Filter, AlertCircle, Flag, Camera } from 'lucide-react';
import ImageWrapper from './ImageWrapper';
import ImageUploader from './ImageUploader';
import { motion, AnimatePresence } from 'motion/react';
import { showAppToast } from '../utils/toast';
import { DEFAULT_AVATAR_FALLBACK_URL, getDisplayImageUrl, isPersistedImageUrl } from '../utils/cloudinary';
import { extractBanStatusFromRecord } from '../lib/authService';
import { useOverlayBackHandler } from '../utils/backNavigation';
import {
  getAuthorTagMeta,
  isMinorFromBirthday,
  isR18AuthorTag,
  isR18FilterEnabledForUser,
} from '../utils/ageCompliance';
import { AuthorNoteCard } from './AuthorNoteCard';
import {
  getCachedAuthorPosts,
  getCachedAuthorProfile,
  getCachedAuthorSeries,
  getCachedFollowRelations,
  getCachedIsFollowing,
  getCachedUserProfilesByIds,
  invalidateAuthorDataCache,
  invalidateHomePostsCache,
  updateCachedFollowStatus,
} from '../utils/dataCache';

interface AuthorProfileProps {
  authorId: string;
  user: AppUser | null;
  onNavigate: (route: string) => void;
  onSelectPost: (postId: string) => void;
  onStartChat?: (authorId: string) => void;
  onBack: () => void;
}

export default function AuthorProfile({ authorId, user, onNavigate, onSelectPost, onStartChat, onBack }: AuthorProfileProps) {
  const [author, setAuthor] = useState<AppUser | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [seriesList, setSeriesList] = useState<Series[]>([]);
  const [loading, setLoading] = useState(true);
  const [followersCount, setFollowersCount] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [isFollowing, setIsFollowing] = useState(false);
  const [followingLoading, setFollowingLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'posts' | 'series'>('posts');

  // Modal states for followers & following lists
  const [showFollowersModal, setShowFollowersModal] = useState(false);
  const [showFollowingModal, setShowFollowingModal] = useState(false);
  const [followersList, setFollowersList] = useState<Follow[]>([]);
  const [followingList, setFollowingList] = useState<Follow[]>([]);
  const [profilesMap, setProfilesMap] = useState<Record<string, { username: string; avatar: string }>>({});
  
  // Series Detail & Delete Modal states
  const [viewingSeries, setViewingSeries] = useState<Series | null>(null);
  const [deleteSeriesTarget, setDeleteSeriesTarget] = useState<Series | null>(null);
  const [deleteOption, setDeleteOption] = useState<'unbind' | 'destroy' | 'manage'>('unbind');
  const [isDeletingSeries, setIsDeletingSeries] = useState(false);
  const [selectedChaptersToRemove, setSelectedChaptersToRemove] = useState<string[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // User report & secondary ban-evasion modal state
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportCategory, setReportCategory] = useState<'normal' | 'secondary_ban_evasion'>('normal');
  const [reportReason, setReportReason] = useState('发布违规/低质内容');
  const [reportCustomReason, setReportCustomReason] = useState('');
  const [reportDetails, setReportDetails] = useState('');
  const [reportEvidenceUrls, setReportEvidenceUrls] = useState<string[]>([]);
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  useOverlayBackHandler(showFollowersModal, () => setShowFollowersModal(false), { closeOnEscape: true });
  useOverlayBackHandler(showFollowingModal, () => setShowFollowingModal(false), { closeOnEscape: true });
  useOverlayBackHandler(Boolean(viewingSeries), () => setViewingSeries(null), { closeOnEscape: true });
  useOverlayBackHandler(
    Boolean(deleteSeriesTarget),
    () => {
      if (!isDeletingSeries) {
        setDeleteSeriesTarget(null);
      }
    },
    { closeOnEscape: true }
  );
  useOverlayBackHandler(
    showReportModal,
    () => {
      if (!reportSubmitting) {
        setShowReportModal(false);
        setReportError(null);
      }
    },
    { closeOnEscape: true }
  );

  const isOwnerOrAuthor = Boolean(user && (user.uid === authorId || user.role === 'owner' || user.email === 'zhoyilee@gmail.com'));

  // Toast trigger helper
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 4000);
  };

  // 1. Fetch Author Profile, Posts, Series, and Follow Relations from TTL cache
  useEffect(() => {
    let cancelled = false;
    const loadProfileBundle = (forceProfileRefresh = false) => {
      if (!forceProfileRefresh) setLoading(true);
      Promise.all([
        getCachedAuthorProfile(authorId, forceProfileRefresh),
        getCachedAuthorPosts(authorId, forceProfileRefresh),
        getCachedAuthorSeries(authorId, forceProfileRefresh),
        getCachedFollowRelations(authorId),
      ])
        .then(([profileData, postsData, seriesData, followRel]) => {
          if (cancelled) return;
          setAuthor(profileData);
          setPosts(postsData);
          setSeriesList(seriesData);
          setFollowersCount(followRel.followers.length);
          setFollowersList(followRel.followers);
          setFollowingCount(followRel.following.length);
          setFollowingList(followRel.following);
        })
        .catch((err) => {
          console.error("Failed to load author profile bundle:", err);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };

    loadProfileBundle(false);

    const handleUserUpdated = (event: Event) => {
      const customEvent = event as CustomEvent<{ uid?: string }>;
      if (!customEvent?.detail?.uid || customEvent.detail.uid === authorId) {
        loadProfileBundle(true);
      }
    };
    window.addEventListener('yuhengge:user-updated', handleUserUpdated);

    return () => {
      cancelled = true;
      window.removeEventListener('yuhengge:user-updated', handleUserUpdated);
    };
  }, [authorId]);

  // Dynamically fetch and cache target users profiles only when followers/following modal opens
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

  // 2. Check if currently logged-in user is following this author (reuses cached following_ids if present)
  useEffect(() => {
    const uid = user?.uid;
    if (!uid || uid === authorId) {
      setIsFollowing(false);
      return;
    }

    let cancelled = false;
    getCachedIsFollowing(uid, authorId)
      .then((following) => {
        if (!cancelled) setIsFollowing(following);
      })
      .catch((err) => {
        console.error("Failed to check follow connection status:", err);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.uid, authorId]);

  const handleFollowToggle = async () => {
    if (!user || !author) return;
    setFollowingLoading(true);

    try {
      if (isFollowing) {
        await supabaseDb.unfollowUser(user.uid, author.uid);
        setIsFollowing(false);
        setFollowersCount((c) => Math.max(0, c - 1));
        setFollowersList((prev) => prev.filter((f) => f.followerId !== user.uid));
        updateCachedFollowStatus(user.uid, author.uid, false);
      } else {
        const followPayload: Omit<Follow, 'id'> = {
          followerId: user.uid,
          followerName: user.username,
          followerAvatar: user.avatar || '',
          followingId: author.uid,
          followingName: author.username,
          followingAvatar: author.avatar || '',
          createdAt: new Date().toISOString(),
        };
        const fullFollow = await supabaseDb.followUser(followPayload);
        setIsFollowing(true);
        setFollowersCount((c) => c + 1);
        setFollowersList((prev) => [fullFollow, ...prev.filter((f) => f.followerId !== user.uid)]);
        updateCachedFollowStatus(user.uid, author.uid, true, fullFollow);

        // Send a push notification securely
        try {
          await supabaseDb.createNotification({
            recipientId: author.uid,
            senderId: user.uid,
            senderName: user.username,
            senderAvatar: user.avatar || '',
            type: 'follow',
            title: '新增粉丝关注',
            body: `用户「${user.username}」已开始关注您！`,
            read: false,
            createdAt: new Date().toISOString(),
          });
        } catch (_) {}
      }
    } catch (err: any) {
      console.error("Failed to toggle follow:", err);
      showAppToast("操作失败：" + (err.message || String(err)), "error");
    } finally {
      setFollowingLoading(false);
    }
  };

  const openReportModal = () => {
    setReportCategory('normal');
    setReportReason('发布违规/低质内容');
    setReportCustomReason('');
    setReportDetails('');
    setReportEvidenceUrls([]);
    setReportError(null);
    setShowReportModal(true);
  };

  const handleSubmitUserReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !author || reportSubmitting) return;

    const cleanDetails = reportDetails.trim();
    const resolvedReason =
      reportCategory === 'secondary_ban_evasion'
        ? '二次举报（已封禁人员开小号）'
        : reportReason === '其他违规行为'
          ? reportCustomReason.trim() || '其他违规行为'
          : reportReason;

    if (!resolvedReason.trim()) {
      setReportError('请选择或填写具体举报原因');
      return;
    }

    if (reportCategory === 'secondary_ban_evasion') {
      if (!cleanDetails) {
        setReportError('选择二次举报时，请填写情况说明或原封禁账号线索');
        return;
      }
      if (reportEvidenceUrls.length === 0) {
        setReportError('选择二次举报时，请至少上传一张截图作为关联证据');
        return;
      }
    }

    setReportError(null);
    setReportSubmitting(true);
    try {
      const result = await supabaseDb.submitUserReport({
        targetUserId: author.uid,
        reportCategory,
        reason: resolvedReason,
        details: cleanDetails,
        evidenceUrls: reportEvidenceUrls,
      });

      setShowReportModal(false);

      if (result.autoBanned) {
        setAuthor((prev) =>
          prev
            ? {
                ...prev,
                status: 'banned',
                isBanned: true,
                wasBanned: true,
                banReason: result.banReason || '触发二次举报联动封禁（关联同名封禁账号）',
                bannedUntil: result.bannedUntil ?? null,
              }
            : prev
        );
        invalidateAuthorDataCache(author.uid);
        showAppToast('系统已核实其关联封禁记录并自动处理', 'success');
        showToast('🛡️ 系统已核实其关联封禁记录并自动处理');
      } else {
        showAppToast('举报已提交至管理后台人工核查', 'success');
        showToast('✅ 举报已提交至管理后台人工核查');
      }
    } catch (err: any) {
      console.error('Failed to submit user report:', err);
      setReportError(err?.message || '提交举报失败，请稍后重试');
    } finally {
      setReportSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-32">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
        <span className="text-gray-500 text-xs mt-3 font-semibold">正在查阅用户档案...</span>
      </div>
    );
  }

  if (!author) {
    return (
      <div className="max-w-xl mx-auto mt-20 p-8 text-center bg-white rounded-3xl border border-gray-100 shadow-sm">
        <h3 className="text-sm font-bold text-gray-800 font-display">未查找到该用户</h3>
        <p className="text-xs text-gray-400 mt-2">抱歉，无法找到该用户的信息。该账号可能已注销或不存在。</p>
        <button
          onClick={onBack}
          className="mt-6 px-4 py-2 bg-indigo-600 text-white text-xs font-bold rounded-xl transition-all shadow-sm cursor-pointer"
        >
          返回上一页
        </button>
      </div>
    );
  }

  const isDeactivated = Boolean(author.isDeactivated || author.status === 'deactivated');
  if (isDeactivated) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className="max-w-xl mx-auto mt-14 px-4"
      >
        <div className="p-8 text-center bg-white rounded-3xl border border-stone-200/80 shadow-sm space-y-4">
          <div className="h-14 w-14 rounded-2xl bg-stone-100 text-stone-400 flex items-center justify-center mx-auto">
            <User className="h-7 w-7" />
          </div>
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-stone-100 text-stone-500 border border-stone-200">
              已注销账号
            </div>
            <h3 className="text-base font-bold text-stone-900 font-display">已注销用户</h3>
            <p className="text-xs text-stone-500 leading-relaxed max-w-sm mx-auto">
              该用户已主动永久注销欲衡阁账号，其个人资料与主页展示已停用。
            </p>
          </div>
          <button
            type="button"
            onClick={onBack}
            className="mt-2 px-5 py-2.5 bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold rounded-xl transition-all shadow-sm cursor-pointer inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>返回上一页</span>
          </button>
        </div>
      </motion.div>
    );
  }

  const isMinorLocked = isMinorFromBirthday(user?.birthday);
  const isR18FilterActive = isR18FilterEnabledForUser(user);
  const isR18TaggedAuthor = isR18AuthorTag(author);

  if (isR18FilterActive && isR18TaggedAuthor) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className="max-w-xl mx-auto mt-14 px-4"
      >
        <div className="p-8 text-center bg-[#fdfaf6] rounded-3xl border border-[#ebe1d4] shadow-sm space-y-4">
          <div className="h-14 w-14 rounded-2xl bg-rose-50 text-rose-600 border border-rose-100 flex items-center justify-center mx-auto">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200/80">
              {isMinorLocked ? '未成年人合规保护' : 'R18 过滤已开启'}
            </div>
            <h3 className="text-base font-bold text-stone-900 font-display">
              已屏蔽 R18 创作者主页
            </h3>
            <p className="text-xs text-stone-600 leading-relaxed max-w-sm mx-auto">
              {isMinorLocked
                ? '未满 18 周岁合规保护生效中。该创作者创作倾向标签为 R18，系统已为您自动过滤并屏蔽其主页及所有内容。'
                : '该创作者的创作倾向标签为 R18。您当前已开启 R18 内容过滤，系统已为您直接过滤并隐藏该主页。'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={onBack}
              className="px-5 py-2.5 bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold rounded-xl transition-all shadow-sm cursor-pointer inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>返回上一页</span>
            </button>
            {user && !isMinorLocked && (
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="px-4 py-2.5 bg-white hover:bg-stone-50 text-stone-700 border border-[#e6dccf] text-xs font-bold rounded-xl transition-all cursor-pointer"
              >
                前往个人设置调整
              </button>
            )}
          </div>
        </div>
      </motion.div>
    );
  }

  const isCreator = Boolean(
    author.role === 'author' ||
      author.role === 'owner' ||
      posts.length > 0 ||
      seriesList.length > 0
  );
  const targetBanStatus = extractBanStatusFromRecord(author);
  const totalReceivedLikes = posts.reduce((acc, p) => acc + (p.likes || 0), 0);

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-4xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-6 sm:space-y-8 text-left relative"
    >
      {/* Back button */}
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="p-2 rounded-lg bg-white border border-gray-100 text-gray-500 hover:text-gray-700 transition-colors shadow-sm cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <span className="text-xs text-gray-400 font-bold">
          {isCreator ? '作者主页' : '用户主页'} / {author.username}
        </span>
      </div>

      {/* Profile Header */}
      {(() => {
        const isOwner = author.role === 'owner';
        const isAuthor = author.role === 'author';
        const authorLevel = author.level || 'normal';

        let cardClass = "bg-white rounded-3xl border border-gray-100 p-6 sm:p-8 md:p-10 shadow-sm flex flex-col md:flex-row items-center gap-6 sm:gap-8 md:gap-10 relative overflow-hidden w-full text-left";
        let nameClass = "font-display font-bold text-gray-900 text-2xl sm:text-3xl leading-none";
        let textClass = "text-gray-500 text-xs sm:text-sm font-medium flex items-center justify-center md:justify-start gap-1";
        let metaClass = "text-gray-400 text-xs flex items-center justify-center md:justify-start gap-3";
        let ringClass = "h-24 w-24 sm:h-28 sm:w-28 rounded-full object-cover border-4 border-indigo-50 shadow-md shrink-0 ring-4 ring-indigo-50";
        let statsClass = "grid grid-cols-2 divide-x divide-gray-100 bg-gray-50/50 rounded-2xl border border-gray-100 p-4 sm:p-5 text-center";
        let statsNumClass = "block font-display text-base font-bold text-gray-900";
        let statsLabelClass = "text-[10px] text-gray-500";
        let buttonFollowClass = "flex items-center gap-1.5 text-gray-600 bg-gray-50 hover:bg-gray-100 border border-gray-100 px-3 py-1.5 rounded-lg transition-colors cursor-pointer";
        let buttonFollowSpanClass = "text-indigo-600 font-bold font-display";
        let levelBadge = null;
        let sparklesElement = null;
        let bioBanner = null;

        if (isOwner) {
          cardClass = "bg-gradient-to-br from-zinc-950 via-purple-950/90 to-zinc-900 rounded-3xl border-2 border-purple-550/80 p-6 sm:p-8 md:p-10 shadow-[0_20px_50px_rgba(168,85,247,0.25)] flex flex-col md:flex-row items-center gap-6 sm:gap-8 md:gap-10 relative overflow-hidden w-full text-white text-left";
          nameClass = "font-display font-black text-transparent bg-clip-text bg-gradient-to-r from-purple-400 via-pink-400 to-indigo-300 text-2xl sm:text-3xl leading-none tracking-tight";
          textClass = "text-purple-200/80 text-xs sm:text-sm font-medium flex items-center justify-center md:justify-start gap-1";
          metaClass = "text-purple-300/65 text-xs flex items-center justify-center md:justify-start gap-3";
          ringClass = "h-24 w-24 sm:h-28 sm:w-28 rounded-full object-cover border-4 border-purple-500/30 shadow-md shrink-0 ring-4 ring-purple-500 ring-offset-2 ring-offset-zinc-950";
          statsClass = "grid grid-cols-2 divide-x divide-purple-500/10 bg-zinc-900/85 rounded-2xl border border-purple-550/20 p-4 sm:p-5 text-center";
          statsNumClass = "block font-display text-base font-extrabold text-purple-300";
          statsLabelClass = "text-[10px] text-purple-200/60";
          buttonFollowClass = "flex items-center gap-1.5 text-purple-200 bg-purple-900/40 hover:bg-purple-900/65 border border-purple-800/50 px-3 py-1.5 rounded-lg transition-colors cursor-pointer";
          buttonFollowSpanClass = "text-purple-300 font-bold font-display";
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
            cardClass = "bg-gradient-to-br from-amber-100/45 via-white to-orange-50/35 rounded-3xl border-2 border-amber-300 p-6 sm:p-8 md:p-10 shadow-[0_15px_35px_rgba(245,158,11,0.12)] flex flex-col md:flex-row items-center gap-6 sm:gap-8 md:gap-10 relative overflow-hidden w-full text-left";
            nameClass = "font-display font-black text-transparent bg-clip-text bg-gradient-to-r from-amber-550 via-amber-700 to-rose-600 text-2xl sm:text-3xl leading-none tracking-tight";
            textClass = "text-amber-850/90 text-xs sm:text-sm font-medium flex items-center justify-center md:justify-start gap-1";
            metaClass = "text-amber-600/70 text-xs flex items-center justify-center md:justify-start gap-3";
            ringClass = "h-24 w-24 sm:h-28 sm:w-28 rounded-full object-cover border-4 border-white shadow-md shrink-0 ring-4 ring-amber-400 ring-offset-2 ring-offset-amber-50 animate-pulse";
            statsClass = "grid grid-cols-2 divide-x divide-amber-200/40 bg-gradient-to-br from-amber-50/70 to-orange-50/40 rounded-2xl border border-amber-100 p-4 sm:p-5 text-center shadow-2xs";
            statsNumClass = "block font-display text-base font-black text-amber-800";
            statsLabelClass = "text-[10px] text-amber-600/80";
            levelBadge = (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black bg-gradient-to-r from-amber-500 to-rose-500 text-white shadow-md border border-amber-400/30 animate-bounce">
                👑 特邀作者 (VIP Guest)
              </span>
            );
            bioBanner = (
              <div className="text-[10px] sm:text-[11px] bg-amber-50/70 text-amber-800 font-semibold px-3 py-1.5 rounded-xl border border-amber-100 mt-1 max-w-md">
                🏆 特邀专栏：平台重磅特邀常驻名家，作品享有最高置顶创作权益。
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
            cardClass = "bg-gradient-to-br from-emerald-50/60 via-white to-emerald-50/10 rounded-3xl border-2 border-emerald-250 p-6 sm:p-8 md:p-10 shadow-[0_8px_30px_rgba(16,185,129,0.06)] flex flex-col md:flex-row items-center gap-6 sm:gap-8 md:gap-10 relative overflow-hidden w-full text-left";
            nameClass = "font-display font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-emerald-600 via-teal-700 to-emerald-950 text-2xl sm:text-3xl leading-none";
            textClass = "text-emerald-800/80 text-xs sm:text-sm font-medium flex items-center justify-center md:justify-start gap-1";
            metaClass = "text-emerald-600/60 text-xs flex items-center justify-center md:justify-start gap-3";
            ringClass = "h-24 w-24 sm:h-28 sm:w-28 rounded-full object-cover border-4 border-white shadow-md shrink-0 ring-4 ring-emerald-300";
            statsClass = "grid grid-cols-2 divide-x divide-emerald-100 bg-emerald-50/40 rounded-2xl border border-emerald-100/60 p-4 sm:p-5 text-center";
            statsNumClass = "block font-display text-base font-bold text-emerald-800";
            statsLabelClass = "text-[10px] text-emerald-600";
            levelBadge = (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-bold bg-emerald-600 text-white shadow-xs">
                ✒️ 签约作者 (Signed)
              </span>
            );
            bioBanner = (
              <div className="text-[10px] sm:text-[11px] bg-emerald-50/70 text-emerald-850 font-semibold px-3 py-1.5 rounded-xl border border-emerald-100 mt-1 max-w-md">
                ⭐️ 签约作家：平台官方深度签约作者，持续产出精选优质原创长文。
              </div>
            );
            sparklesElement = (
              <div className="absolute top-0 right-0 h-40 w-40 bg-gradient-to-br from-emerald-100/30 to-transparent rounded-full -mr-16 -mt-16 pointer-events-none"></div>
            );
          } else {
            cardClass = "bg-gradient-to-br from-indigo-50/50 via-white to-sky-50/30 rounded-3xl border border-indigo-100/80 p-6 sm:p-8 md:p-10 shadow-[0_4px_20px_rgba(99,102,241,0.02)] flex flex-col md:flex-row items-center gap-6 sm:gap-8 md:gap-10 relative overflow-hidden w-full text-left";
            nameClass = "font-display font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-indigo-600 to-sky-850 text-2xl sm:text-3xl leading-none";
            textClass = "text-indigo-800/70 text-xs sm:text-sm font-medium flex items-center justify-center md:justify-start gap-1";
            metaClass = "text-indigo-400 text-xs flex items-center justify-center md:justify-start gap-3";
            ringClass = "h-24 w-24 sm:h-28 sm:w-28 rounded-full object-cover border-4 border-white shadow-md shrink-0 ring-4 ring-indigo-150";
            statsClass = "grid grid-cols-2 divide-x divide-indigo-100 bg-indigo-50/20 rounded-2xl border border-indigo-100/40 p-4 sm:p-5 text-center";
            statsNumClass = "block font-display text-base font-bold text-indigo-700";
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
              src={getDisplayImageUrl(author.avatar, {
                fallback: DEFAULT_AVATAR_FALLBACK_URL,
                width: 240,
                height: 240,
                crop: 'fill',
                quality: 'auto:good',
              })}
              alt={author.username}
              className={ringClass}
              referrerPolicy="no-referrer"
            />

            <div className="space-y-3 text-center md:text-left flex-grow">
              <div className="flex flex-col sm:flex-row items-center gap-2 sm:gap-3 justify-center md:justify-start flex-wrap">
                <h2 className={nameClass}>
                  {author.username}
                </h2>
                {levelBadge}
                {(isAuthor || isOwner || isCreator) && (() => {
                  const tagMeta = getAuthorTagMeta(author.authorTag);
                  return (
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold ${tagMeta.badgeClass}`}
                      title={tagMeta.description}
                    >
                      {tagMeta.label}
                    </span>
                  );
                })()}
                {targetBanStatus.isBanned && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 text-white shadow-xs">
                    <ShieldAlert className="h-3 w-3" />
                    已封禁
                  </span>
                )}
              </div>

              <p className={textClass}>
                <span className="flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5" />
                  加入于: {new Date(author.createdAt).toLocaleDateString()}
                </span>
                {author.birthday && (
                  <span className="flex items-center gap-1 font-mono">
                    🎂 生日: {author.birthday}
                  </span>
                )}
              </p>

              {bioBanner}

              <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 text-xs font-semibold pt-1">
                <button
                  onClick={() => setShowFollowingModal(true)}
                  className={buttonFollowClass}
                >
                  <span className={buttonFollowSpanClass}>{followingCount}</span>
                  <span className={`${isOwner ? 'text-purple-300/60' : 'text-gray-400'} font-medium`}>关注中</span>
                </button>
                {isCreator && (
                  <button
                    onClick={() => setShowFollowersModal(true)}
                    className={buttonFollowClass}
                  >
                    <span className={buttonFollowSpanClass}>{followersCount}</span>
                    <span className={`${isOwner ? 'text-purple-300/60' : 'text-gray-400'} font-medium`}>粉丝</span>
                  </button>
                )}
              </div>
            </div>

            {/* Right Buttons or Stats panel */}
            <div className="flex flex-col gap-4 w-full md:w-auto shrink-0 text-center sm:text-left items-stretch md:items-end z-10">
              {isCreator ? (
                <div className={statsClass}>
                  <div className="px-3">
                    <span className={statsNumClass}>{posts.length}</span>
                    <span className={statsLabelClass}>公开发表</span>
                  </div>
                  <div className="px-3">
                    <span className={statsNumClass}>{totalReceivedLikes}</span>
                    <span className={statsLabelClass}>所获赞数</span>
                  </div>
                </div>
              ) : (
                <div className={statsClass}>
                  <div className="px-3">
                    <span className={statsNumClass}>读者</span>
                    <span className={statsLabelClass}>社区身份</span>
                  </div>
                  <div className="px-3">
                    <span className={`block font-display text-base font-bold ${targetBanStatus.isBanned ? 'text-rose-600' : 'text-emerald-600'}`}>
                      {targetBanStatus.isBanned ? '已封禁' : '正常'}
                    </span>
                    <span className={statsLabelClass}>账号状态</span>
                  </div>
                </div>
              )}

              {user && user.uid !== author.uid && (
                <div className="flex flex-wrap items-center gap-2 justify-center md:justify-end">
                  {isCreator && (
                    <button
                      onClick={handleFollowToggle}
                      disabled={followingLoading}
                      className={`flex-1 md:flex-initial py-2 px-4 rounded-xl text-xs font-bold shadow-2xs hover:shadow transition-all cursor-pointer flex items-center justify-center gap-1 ${
                        isFollowing
                          ? 'bg-gray-100 hover:bg-gray-200 text-gray-700'
                          : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                      }`}
                    >
                      {followingLoading ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : isFollowing ? (
                        '已关注'
                      ) : (
                        '关注作者'
                      )}
                    </button>
                  )}

                  {onStartChat && (
                    <button
                      onClick={() => onStartChat(author.uid)}
                      className={`py-2 rounded-xl text-xs font-bold bg-indigo-50 border border-indigo-100 hover:bg-indigo-100 text-indigo-600 transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                        isCreator ? 'px-3' : 'flex-1 md:flex-initial px-4'
                      }`}
                      title="发送私信"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      <span>私信</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={openReportModal}
                    className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 border ${
                      isOwner
                        ? 'bg-rose-950/60 border-rose-500/40 text-rose-200 hover:bg-rose-900/70'
                        : 'bg-rose-50 border-rose-100 hover:bg-rose-100 text-rose-600'
                    }`}
                    title="举报该用户"
                  >
                    <Flag className="h-3.5 w-3.5" />
                    <span>举报用户</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Author Note Card ("作者的话") */}
      {isCreator && (author.updatePlan || author.authorSchedule) && (
        <AuthorNoteCard
          authorName={author.username}
          authorTag={author.authorTag}
          authorSchedule={author.authorSchedule}
          updatePlan={author.updatePlan}
          theme={author.authorNoteTheme}
        />
      )}

      {/* Publications / Series Tabs (Creator) or Reader Overview */}
      {!isCreator ? (
        <div className="bg-white rounded-3xl border border-gray-100 p-8 sm:p-10 text-center shadow-sm space-y-3">
          <div className="h-12 w-12 rounded-2xl bg-gray-50 border border-gray-100 text-gray-400 flex items-center justify-center mx-auto">
            <User className="h-6 w-6" />
          </div>
          <h3 className="font-display font-bold text-sm text-gray-900">读者个人主页</h3>
          <p className="text-xs text-gray-400 max-w-md mx-auto leading-relaxed">
            该用户当前为社区读者身份，暂未开启专栏创作与作品连载。
            {user && user.uid !== author.uid ? ' 如需交流可通过上方「私信」联系，如发现违规行为或疑似封禁小号可通过「举报用户」提交核查。' : ''}
          </p>
        </div>
      ) : (
      <div className="space-y-6">
        <div className="flex items-center justify-between border-b border-gray-100 pb-3">
          <div className="flex items-center gap-4">
            <button
              onClick={() => setActiveTab('posts')}
              className={`font-display font-bold text-base flex items-center gap-2 pb-2 -mb-3 transition-colors cursor-pointer border-b-2 ${
                activeTab === 'posts'
                  ? 'border-indigo-600 text-gray-900'
                  : 'border-transparent text-gray-400 hover:text-gray-600'
              }`}
            >
              <BookOpen className="h-4 w-4" />
              <span>所有作品 ({posts.length})</span>
            </button>

            <button
              onClick={() => setActiveTab('series')}
              className={`font-display font-bold text-base flex items-center gap-2 pb-2 -mb-3 transition-colors cursor-pointer border-b-2 ${
                activeTab === 'series'
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-gray-400 hover:text-gray-600'
              }`}
            >
              <Layers className="h-4 w-4" />
              <span>连载专栏合集 ({seriesList.length})</span>
            </button>
          </div>

          {isOwnerOrAuthor && activeTab === 'series' && (
            <button
              onClick={() => onNavigate('write')}
              className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 rounded-xl text-xs font-bold transition-all cursor-pointer shadow-3xs"
            >
              + 创作新连载系列
            </button>
          )}
        </div>

        {/* TAB 1: ALL POSTS FEED */}
        {activeTab === 'posts' && (() => {
          const isOwnProfile = Boolean(user && user.uid === authorId);
          const shouldFilterR18 = isMinorLocked || (isR18FilterActive && !isOwnProfile);
          const visiblePosts = shouldFilterR18 ? posts.filter((p) => !p.isR18) : posts;
          const hiddenR18Count = shouldFilterR18 ? posts.filter((p) => p.isR18).length : 0;

          if (visiblePosts.length === 0) {
            return (
              <div className="text-center py-16 bg-white rounded-3xl border border-gray-100 shadow-sm space-y-2 px-4">
                <BookOpen className="h-8 w-8 text-gray-300 mx-auto mb-2" />
                <p className="text-gray-400 text-xs">
                  {hiddenR18Count > 0
                    ? isMinorLocked
                      ? `未满 18 周岁合规保护生效中，已强制隐藏 ${hiddenR18Count} 篇限制级作品。`
                      : `当前已开启 R18 安全过滤，已为您隐藏 ${hiddenR18Count} 篇限制级作品。`
                    : '该作者暂未公开发表任何博文作品。'}
                </p>
              </div>
            );
          }

          return (
            <div className="space-y-4">
              {hiddenR18Count > 0 && (
                <div className="rounded-2xl bg-gray-50 border border-gray-100 px-4 py-2.5 text-xs text-gray-500 flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-rose-500 shrink-0" />
                  <span>
                    {isMinorLocked
                      ? `未满 18 周岁合规保护生效中，已自动屏蔽该作者的 ${hiddenR18Count} 篇 R18 作品。`
                      : `当前已开启 R18 安全过滤，已自动隐藏该作者的 ${hiddenR18Count} 篇 R18 作品。`}
                  </span>
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {visiblePosts.map((post) => {
                const textContent = post.content || '';
                const cleanSummary = textContent
                  .replace(/[#*`_~]/g, '') // Remove Markdown syntax characters
                  .slice(0, 100) + (textContent.length > 100 ? '...' : '');

                return (
                  <div
                    key={post.id}
                    onClick={() => onSelectPost(post.id)}
                    className="group bg-white rounded-2xl border border-gray-100 p-5 sm:p-6 shadow-3xs hover:shadow-2xs hover:border-gray-200 transition-all duration-300 flex flex-col justify-between cursor-pointer"
                  >
                    <div className="space-y-3.5">
                      <div className="aspect-video rounded-xl overflow-hidden border border-gray-100 bg-gray-50 relative shrink-0">
                        <ImageWrapper
                          src={post.coverImage || post.images?.[0] || 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=400&q=80'}
                          alt={post.title}
                          width={400}
                          isR18={post.isR18}
                          enableLightbox={false}
                          className="w-full h-full object-cover object-center transition-transform group-hover:scale-102"
                          placeholderClassName="w-full h-full"
                        />
                        {post.isR18 && (
                          <span className="absolute top-2 left-2 z-20 pointer-events-none bg-rose-600 text-white text-[9px] font-extrabold px-1.5 py-0.5 rounded shadow-2xs">
                            R18
                          </span>
                        )}
                        {post.seriesTitle && (
                          <span className="absolute bottom-2 left-2 z-20 pointer-events-none bg-black/70 backdrop-blur-xs text-white text-[9px] font-bold px-2 py-0.5 rounded-md flex items-center gap-1">
                            <Layers className="h-2.5 w-2.5 text-indigo-400" />
                            《{post.seriesTitle}》第 {post.seriesOrder || 1} 篇
                          </span>
                        )}
                      </div>

                      <div className="space-y-1">
                        <h4 className="font-bold text-gray-950 line-clamp-1 group-hover:text-indigo-600 transition-colors text-sm font-display">
                          {post.title}
                        </h4>
                        <p className="text-[11px] text-gray-400 line-clamp-2 leading-relaxed">
                          {cleanSummary}
                        </p>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-gray-50 flex items-center justify-between text-[10px] text-gray-400 font-semibold">
                      <span>{new Date(post.createdAt).toLocaleDateString()}</span>
                      <div className="flex items-center gap-2">
                        <span className="flex items-center gap-0.5">
                          <Eye className="h-3 w-3" />
                          {post.views || 0}
                        </span>
                        <span className="flex items-center gap-0.5 text-rose-500">
                          <Heart className="h-3 w-3 fill-rose-500 text-rose-500" />
                          {post.likes || 0}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
              </div>
            </div>
          );
        })()}

        {/* TAB 2: SERIES COLLECTIONS */}
        {activeTab === 'series' && (
          seriesList.length === 0 ? (
            <div className="text-center py-16 bg-white rounded-3xl border border-gray-100 shadow-sm space-y-3">
              <Layers className="h-10 w-10 text-gray-300 mx-auto" />
              <div className="space-y-1">
                <p className="text-gray-800 font-bold text-sm">该作者暂未创建连载系列</p>
                <p className="text-gray-400 text-xs">连载合集支持章节上下翻页、全书目录聚合与沉浸式长篇阅读体验。</p>
              </div>
              {isOwnerOrAuthor && (
                <button
                  onClick={() => onNavigate('write')}
                  className="mt-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl transition-all shadow-3xs cursor-pointer"
                >
                  去写一篇并创建系列
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {seriesList.map((series) => {
                const chapters = posts
                  .filter((p) => p.seriesId === series.id)
                  .sort((a, b) => (Number(a.seriesOrder) || 1) - (Number(b.seriesOrder) || 1));
                
                const hasR18 = Boolean(series.hasR18Content || chapters.some((p) => p.isR18));
                const isFilteredR18 = isR18FilterActive && hasR18;

                const statusBadge = series.status === 'completed' ? (
                  <span className="bg-emerald-50 text-emerald-700 font-bold text-[10px] px-2 py-0.5 rounded-md border border-emerald-200/60">
                    已完结
                  </span>
                ) : series.status === 'hiatus' ? (
                  <span className="bg-amber-50 text-amber-700 font-bold text-[10px] px-2 py-0.5 rounded-md border border-amber-200/60">
                    已停更
                  </span>
                ) : (
                  <span className="bg-indigo-50 text-indigo-700 font-bold text-[10px] px-2 py-0.5 rounded-md border border-indigo-200/60">
                    连载中
                  </span>
                );

                return (
                  <div
                    key={series.id}
                    className={`bg-white rounded-3xl border border-gray-100 p-5 sm:p-6 shadow-3xs hover:shadow-2xs transition-all duration-300 flex flex-col justify-between relative group ${
                      isFilteredR18 ? 'opacity-60 grayscale hover:grayscale-0 hover:opacity-95' : ''
                    }`}
                  >
                    <div className="space-y-3.5">
                      {/* Top status & badges */}
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          {statusBadge}
                          {hasR18 && (
                            <span className="bg-rose-500 text-white font-extrabold text-[9px] px-1.5 py-0.5 rounded shadow-2xs">
                              R-18
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-gray-400 font-mono font-semibold">
                          共 {chapters.length || series.postsCount || 0} 章节
                        </span>
                      </div>

                      {/* Title & Description */}
                      <div className="space-y-1.5">
                        <h4
                          onClick={() => {
                            if (isFilteredR18) {
                              showToast(
                                isMinorLocked
                                  ? "🛡️ 未满 18 周岁合规保护已锁定，敏感章节不可访问"
                                  : "🛡️ 已开启 R-18 过滤保护，部分敏感章节已自动为您隐藏"
                              );
                            }
                            setViewingSeries(series);
                          }}
                          className="font-display font-extrabold text-base text-gray-900 group-hover:text-indigo-600 transition-colors cursor-pointer flex items-center gap-1"
                        >
                          <span>《{series.title}》</span>
                        </h4>
                        <p className="text-xs text-gray-500 line-clamp-2 leading-relaxed">
                          {series.description || '作者未填写该系列详细简介。'}
                        </p>
                      </div>

                      {/* Preview Chapter Pills */}
                      {chapters.length > 0 && (
                        <div className="pt-2 border-t border-gray-50 space-y-1.5">
                          <span className="text-[10px] text-gray-400 font-bold uppercase tracking-wider block">章节预览</span>
                          <div className="space-y-1">
                            {chapters.slice(0, 3).map((ch) => {
                              const isChapterSensitive = Boolean(ch.isR18 && isR18FilterActive);
                              return (
                                <div
                                  key={ch.id}
                                  onClick={() => {
                                    if (isChapterSensitive) {
                                      showToast(
                                        isMinorLocked
                                          ? "🛡️ 未满 18 周岁账号已强制锁定 R-18 合规保护，敏感章节不可访问"
                                          : "🛡️ 该章节包含 R-18 敏感内容，当前过滤保护已生效"
                                      );
                                      return;
                                    }
                                    onSelectPost(ch.id);
                                  }}
                                  className="flex items-center justify-between text-[11px] p-1.5 rounded-lg hover:bg-indigo-50/50 text-gray-700 hover:text-indigo-600 transition-colors cursor-pointer group/item"
                                >
                                  <span className="font-medium truncate max-w-[200px] flex items-center gap-1">
                                    <span className="font-mono text-gray-400 text-[10px]">#{ch.seriesOrder || 1}</span>
                                    {isChapterSensitive ? (
                                      <span className="text-gray-400 italic flex items-center gap-1">
                                        <ShieldAlert className="h-3 w-3 text-rose-500" />
                                        [限制级章节 · 保护遮罩中]
                                      </span>
                                    ) : (
                                      <span>{ch.title}</span>
                                    )}
                                  </span>
                                  <ChevronRight className="h-3 w-3 text-gray-300 group-hover/item:text-indigo-500" />
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Bottom Action Buttons */}
                    <div className="mt-5 pt-3 border-t border-gray-50 flex items-center justify-between gap-2">
                      <button
                        onClick={() => {
                          if (isFilteredR18) {
                            showToast(
                              isMinorLocked
                                ? "🛡️ 未满 18 周岁合规保护已锁定，敏感章节不可访问"
                                : "🛡️ 已开启 R-18 过滤保护，部分敏感章节已自动为您隐藏"
                            );
                          }
                          setViewingSeries(series);
                        }}
                        className="flex-1 py-1.5 px-3 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        <span>查阅完整连载目录</span>
                      </button>

                      {isOwnerOrAuthor && (
                        <button
                          onClick={() => {
                            setDeleteSeriesTarget(series);
                            setDeleteOption('unbind');
                            setSelectedChaptersToRemove([]);
                          }}
                          className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1 shrink-0"
                          title="解散或删除此系列"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        )}
      </div>
      )}

      {/* Series Detail Directory Modal */}
      <AnimatePresence>
      {viewingSeries && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="fixed inset-0 bg-gray-900/45 backdrop-blur-xs" onClick={() => setViewingSeries(null)} />
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="bg-white rounded-t-3xl sm:rounded-3xl border border-gray-100 shadow-2xl max-w-xl w-full max-h-[88dvh] sm:max-h-[85dvh] overflow-hidden flex flex-col z-10 relative text-left pb-safe"
          >
            {/* Header */}
            <div className="p-5 border-b border-gray-100 flex items-start justify-between gap-3 bg-gray-50/50">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h3 className="font-display font-extrabold text-gray-900 text-base">
                    《{viewingSeries.title}》
                  </h3>
                  {viewingSeries.status === 'completed' && (
                    <span className="bg-emerald-50 text-emerald-700 font-bold text-[9px] px-2 py-0.5 rounded-md border border-emerald-200/60">
                      已完结
                    </span>
                  )}
                  {viewingSeries.status === 'hiatus' && (
                    <span className="bg-amber-50 text-amber-700 font-bold text-[9px] px-2 py-0.5 rounded-md border border-amber-200/60">
                      已停更
                    </span>
                  )}
                </div>
                <p className="text-xs text-gray-500 leading-relaxed">
                  {viewingSeries.description || '作者未填写该系列详细简介。'}
                </p>
              </div>
              <button
                onClick={() => setViewingSeries(null)}
                className="p-1 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100 transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Chapters list */}
            <div className="p-5 overflow-y-auto divide-y divide-gray-50 flex-1 space-y-2">
              {(() => {
                const chapters = posts
                  .filter((p) => p.seriesId === viewingSeries.id)
                  .sort((a, b) => (Number(a.seriesOrder) || 1) - (Number(b.seriesOrder) || 1));

                if (chapters.length === 0) {
                  return (
                    <div className="text-center py-12 text-gray-400 text-xs">
                      本系列暂未收录公开发表的博文章节。
                    </div>
                  );
                }

                return chapters.map((ch) => {
                  const isSensitive = Boolean(ch.isR18 && isR18FilterActive);

                  return (
                    <div
                      key={ch.id}
                      onClick={() => {
                        if (isSensitive) {
                          showToast(
                            isMinorLocked
                              ? "🛡️ 未满 18 周岁账号已强制锁定 R-18 合规保护，敏感章节不可访问。"
                              : "🛡️ 该章节包含 R-18 敏感内容，当前过滤保护已生效。如需查阅可在个人设置中关闭过滤。"
                          );
                          return;
                        }
                        setViewingSeries(null);
                        onSelectPost(ch.id);
                      }}
                      className={`py-3 px-3 rounded-2xl flex items-center justify-between gap-3 transition-all cursor-pointer ${
                        isSensitive
                          ? 'bg-rose-50/40 hover:bg-rose-50 border border-rose-100/50'
                          : 'hover:bg-indigo-50/60 border border-transparent'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <span className="w-8 h-8 rounded-xl bg-gray-100 text-gray-700 font-mono font-bold text-xs flex items-center justify-center shrink-0">
                          {ch.seriesOrder || 1}
                        </span>
                        <div>
                          <h5 className="font-bold text-xs text-gray-900 flex items-center gap-1.5">
                            {isSensitive ? (
                              <span className="text-rose-700 italic flex items-center gap-1">
                                <ShieldAlert className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                                [限制级章节 · 已开启保护遮罩]
                              </span>
                            ) : (
                              <span>{ch.title}</span>
                            )}
                            {ch.isR18 && !isSensitive && (
                              <span className="bg-rose-500 text-white font-extrabold text-[8px] px-1 py-0.2 rounded">
                                R-18
                              </span>
                            )}
                          </h5>
                          <span className="text-[10px] text-gray-400 font-mono">
                            发表于: {new Date(ch.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 text-gray-400" />
                    </div>
                  );
                });
              })()}
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Delete / Unbind Series Modal */}
      <AnimatePresence>
      {deleteSeriesTarget && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="fixed inset-0 bg-gray-900/45 backdrop-blur-xs" onClick={() => !isDeletingSeries && setDeleteSeriesTarget(null)} />
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="bg-white rounded-t-3xl sm:rounded-3xl border border-gray-100 shadow-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto flex flex-col z-10 relative text-left pb-safe"
          >
            <div className="p-5 border-b border-gray-100 flex items-center justify-between bg-rose-50/40">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-rose-600" />
                <h3 className="font-display font-bold text-gray-900 text-sm">
                  删除或解散系列合集：《{deleteSeriesTarget.title}》
                </h3>
              </div>
              <button
                disabled={isDeletingSeries}
                onClick={() => setDeleteSeriesTarget(null)}
                className="p-1 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100 transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <p className="text-xs text-gray-600 leading-relaxed">
                请选择您希望如何处置该系列专栏及旗下包含的所有博文作品：
              </p>

              <div className="space-y-2.5">
                {/* Option 1: Unbind / Keep Posts */}
                <label
                  onClick={() => setDeleteOption('unbind')}
                  className={`block p-3.5 rounded-2xl border transition-all cursor-pointer ${
                    deleteOption === 'unbind'
                      ? 'border-indigo-600 bg-indigo-50/40 ring-2 ring-indigo-200'
                      : 'border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="radio"
                      name="deleteOption"
                      checked={deleteOption === 'unbind'}
                      onChange={() => setDeleteOption('unbind')}
                      className="mt-0.5 text-indigo-600 focus:ring-indigo-500"
                    />
                    <div>
                      <h4 className="font-bold text-xs text-gray-900 flex items-center gap-1.5">
                        <span>解散合集，保留所有博文为独立单篇</span>
                        <span className="text-[10px] bg-emerald-100 text-emerald-700 font-extrabold px-1.5 py-0.2 rounded">推荐</span>
                      </h4>
                      <p className="text-[11px] text-gray-500 mt-0.5 leading-normal">
                        仅销毁本合集专栏，旗下所有章节文章完整保留，并转为常规独立单篇作品，读者评论、赞赏与阅读量不受任何影响。
                      </p>
                    </div>
                  </div>
                </label>

                {/* Option 2: Destroy everything */}
                <label
                  onClick={() => setDeleteOption('destroy')}
                  className={`block p-3.5 rounded-2xl border transition-all cursor-pointer ${
                    deleteOption === 'destroy'
                      ? 'border-rose-600 bg-rose-50/40 ring-2 ring-rose-200'
                      : 'border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="radio"
                      name="deleteOption"
                      checked={deleteOption === 'destroy'}
                      onChange={() => setDeleteOption('destroy')}
                      className="mt-0.5 text-rose-600 focus:ring-rose-500"
                    />
                    <div>
                      <h4 className="font-bold text-xs text-rose-700 flex items-center gap-1.5">
                        <span>彻底销毁系列及旗下全部博文</span>
                        <span className="text-[10px] bg-rose-100 text-rose-700 font-extrabold px-1.5 py-0.2 rounded">高风险</span>
                      </h4>
                      <p className="text-[11px] text-gray-500 mt-0.5 leading-normal">
                        永久删除该合集专栏以及隶属于该合集的全部章节文章，此操作不可逆！
                      </p>
                    </div>
                  </div>
                </label>

                {/* Option 3: Manage / Remove specific chapters */}
                <label
                  onClick={() => setDeleteOption('manage')}
                  className={`block p-3.5 rounded-2xl border transition-all cursor-pointer ${
                    deleteOption === 'manage'
                      ? 'border-indigo-600 bg-indigo-50/40 ring-2 ring-indigo-200'
                      : 'border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="radio"
                      name="deleteOption"
                      checked={deleteOption === 'manage'}
                      onChange={() => setDeleteOption('manage')}
                      className="mt-0.5 text-indigo-600 focus:ring-indigo-500"
                    />
                    <div>
                      <h4 className="font-bold text-xs text-gray-900">
                        管理与批量移出特定章节
                      </h4>
                      <p className="text-[11px] text-gray-500 mt-0.5 leading-normal">
                        保留此合集专栏，仅勾选移出特定章节博文使其成为独立单篇作品。
                      </p>
                    </div>
                  </div>
                </label>
              </div>

              {/* If option is 'manage', show chapter selector */}
              {deleteOption === 'manage' && (
                <div className="p-3 bg-gray-50 rounded-2xl border border-gray-200 space-y-2 max-h-48 overflow-y-auto">
                  <span className="text-[10px] font-bold text-gray-600 uppercase tracking-wider block">请勾选需要移出的章节：</span>
                  {posts
                    .filter((p) => p.seriesId === deleteSeriesTarget.id)
                    .map((ch) => {
                      const isChecked = selectedChaptersToRemove.includes(ch.id);
                      return (
                        <label
                          key={ch.id}
                          className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-white text-xs text-gray-800 cursor-pointer font-medium"
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedChaptersToRemove((prev) => [...prev, ch.id]);
                              } else {
                                setSelectedChaptersToRemove((prev) => prev.filter((id) => id !== ch.id));
                              }
                            }}
                            className="rounded text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>第 {ch.seriesOrder || 1} 篇: 《{ch.title}》</span>
                        </label>
                      );
                    })}
                </div>
              )}

              {/* Action buttons */}
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isDeletingSeries}
                  onClick={() => setDeleteSeriesTarget(null)}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition-all cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={isDeletingSeries}
                  onClick={async () => {
                    if (!deleteSeriesTarget || !user) return;
                    setIsDeletingSeries(true);
                    try {
                      const seriesId = deleteSeriesTarget.id;
                      const authorPosts = await supabaseDb.getPostsByAuthor(deleteSeriesTarget.authorId || authorId, false, 500);
                      const seriesPosts = authorPosts.filter((p) => p.seriesId === seriesId);

                      if (deleteOption === 'unbind') {
                        await Promise.all(
                          seriesPosts.map((p) =>
                            supabaseDb.updatePost(p.id, {
                              seriesId: null as any,
                              seriesTitle: null as any,
                              seriesOrder: null as any,
                            })
                          )
                        );
                        await supabaseDb.deleteSeries(seriesId);
                        setSeriesList((prev) => prev.filter((s) => s.id !== seriesId));
                        setPosts((prev) =>
                          prev.map((p) =>
                            p.seriesId === seriesId
                              ? { ...p, seriesId: undefined, seriesTitle: undefined, seriesOrder: undefined }
                              : p
                          )
                        );
                        invalidateAuthorDataCache(authorId);
                        invalidateHomePostsCache();
                        showToast("✅ 合集已解散，旗下所有博文已安全转为独立单篇保存！");
                      } else if (deleteOption === 'destroy') {
                        await Promise.all(seriesPosts.map((p) => supabaseDb.deletePost(p.id)));
                        await supabaseDb.deleteSeries(seriesId);
                        setSeriesList((prev) => prev.filter((s) => s.id !== seriesId));
                        setPosts((prev) => prev.filter((p) => p.seriesId !== seriesId));
                        invalidateAuthorDataCache(authorId);
                        invalidateHomePostsCache();
                        showToast("🗑️ 已彻底销毁该合集及旗下全部关联博文！");
                      } else if (deleteOption === 'manage') {
                        if (selectedChaptersToRemove.length === 0) {
                          showAppToast("请至少勾选一篇需要移出系列的博文章节", "warning");
                          setIsDeletingSeries(false);
                          return;
                        }
                        await Promise.all(
                          selectedChaptersToRemove.map((postId) =>
                            supabaseDb.updatePost(postId, {
                              seriesId: null as any,
                              seriesTitle: null as any,
                              seriesOrder: null as any,
                            })
                          )
                        );

                        const remainingPosts = seriesPosts.filter((p) => !selectedChaptersToRemove.includes(p.id));
                        const nextCount = remainingPosts.length;
                        const nextHasR18 = remainingPosts.some((p) => p.isR18 === true);

                        await supabaseDb.updateSeries(seriesId, {
                          postsCount: nextCount,
                          hasR18Content: nextHasR18,
                          updatedAt: new Date().toISOString(),
                        });

                        const removedSet = new Set(selectedChaptersToRemove);
                        setPosts((prev) =>
                          prev.map((p) =>
                            removedSet.has(p.id)
                              ? { ...p, seriesId: undefined, seriesTitle: undefined, seriesOrder: undefined }
                              : p
                          )
                        );
                        setSeriesList((prev) =>
                          prev.map((s) =>
                            s.id === seriesId
                              ? { ...s, postsCount: nextCount, hasR18Content: nextHasR18 }
                              : s
                          )
                        );
                        setSelectedChaptersToRemove([]);
                        invalidateAuthorDataCache(authorId);
                        invalidateHomePostsCache();
                        showToast(`✅ 已成功将 ${selectedChaptersToRemove.length} 篇博文移出合集！`);
                      }

                      setDeleteSeriesTarget(null);
                    } catch (err: any) {
                      console.error("Failed to delete series:", err);
                      showAppToast("操作失败：" + (err.message || String(err)), "error");
                    } finally {
                      setIsDeletingSeries(false);
                    }
                  }}
                  className={`px-4 py-2 rounded-xl text-xs font-bold text-white transition-all shadow-3xs cursor-pointer flex items-center gap-1 ${
                    deleteOption === 'destroy'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-indigo-600 hover:bg-indigo-700'
                  }`}
                >
                  {isDeletingSeries ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>正在处理中...</span>
                    </>
                  ) : (
                    <span>确认执行操作</span>
                  )}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Global Bottom Toast */}
      <AnimatePresence>
      {toastMessage && (
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          className="fixed bottom-4 sm:bottom-6 right-4 sm:right-6 left-4 sm:left-auto z-50 bg-gray-900/90 backdrop-blur-md text-white text-xs font-bold px-4 py-2.5 rounded-2xl shadow-xl border border-white/10 flex items-center gap-2"
        >
          <AlertCircle className="h-4 w-4 text-indigo-400 shrink-0" />
          <span>{toastMessage}</span>
        </motion.div>
      )}
      </AnimatePresence>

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
                <div className="text-center py-16 text-gray-400 italic text-xs">暂无粉丝关注该作者</div>
              ) : (
                followersList.map((f) => {
                  const liveProfile = profilesMap[f.followerId] || {
                    username: f.followerName,
                    avatar: f.followerAvatar,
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
                      <button
                        onClick={() => {
                          setShowFollowersModal(false);
                          const customEvent = new CustomEvent('navigate-to-author', { detail: f.followerId });
                          window.dispatchEvent(customEvent);
                        }}
                        className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 rounded-lg text-[10px] font-bold transition-all cursor-pointer"
                      >
                        查看
                      </button>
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
              <h3 className="font-display font-bold text-gray-900 text-sm">关注中的作者列表 ({followingCount})</h3>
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
                    avatar: f.followingAvatar,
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
                      <button
                        onClick={() => {
                          setShowFollowingModal(false);
                          const customEvent = new CustomEvent('navigate-to-author', { detail: f.followingId });
                          window.dispatchEvent(customEvent);
                        }}
                        className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 rounded-lg text-[10px] font-bold transition-all cursor-pointer"
                      >
                        查看
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* User Report Modal (Normal Violation / Secondary Ban-Evasion Report) */}
      <AnimatePresence>
      {showReportModal && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            className="fixed inset-0 bg-zinc-950/50 backdrop-blur-xs"
            onClick={() => {
              if (!reportSubmitting) {
                setShowReportModal(false);
                setReportError(null);
              }
            }}
          />
          <motion.form
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onSubmit={handleSubmitUserReport}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-t-3xl sm:rounded-3xl border border-gray-100 shadow-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto z-10 relative text-left p-5 sm:p-7 space-y-5 pb-safe"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-2xl bg-rose-50 text-rose-600 shrink-0">
                  <Flag className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-gray-900 text-base">
                    举报用户「{author.username}」
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    请选择举报类型并附带真实有效说明，站长与审核系统将及时核查处理
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={reportSubmitting}
                onClick={() => {
                  setShowReportModal(false);
                  setReportError(null);
                }}
                className="p-1.5 text-gray-400 hover:text-gray-600 rounded-xl hover:bg-gray-100 transition-colors cursor-pointer disabled:opacity-50"
                aria-label="关闭弹窗"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Report Category Selector */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-gray-700">举报类型</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setReportCategory('normal');
                    if (reportReason === '二次举报（已封禁人员开小号）') {
                      setReportReason('发布违规/低质内容');
                    }
                    setReportError(null);
                  }}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                    reportCategory === 'normal'
                      ? 'bg-indigo-50/70 border-indigo-400 ring-2 ring-indigo-100'
                      : 'bg-gray-50/60 border-gray-200 hover:bg-gray-100/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-gray-900">普通违规举报</span>
                    {reportCategory === 'normal' && <Check className="h-3.5 w-3.5 text-indigo-600" />}
                  </div>
                  <p className="text-[11px] text-gray-500 mt-1">
                    不当言论、恶意骚扰、违规资料或广告引流等行为
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setReportCategory('secondary_ban_evasion');
                    setReportReason('二次举报（已封禁人员开小号）');
                    setReportError(null);
                  }}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                    reportCategory === 'secondary_ban_evasion'
                      ? 'bg-rose-50/80 border-rose-400 ring-2 ring-rose-100'
                      : 'bg-gray-50/60 border-gray-200 hover:bg-gray-100/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-rose-700">二次举报（已封禁人员开小号）</span>
                    {reportCategory === 'secondary_ban_evasion' && <Check className="h-3.5 w-3.5 text-rose-600" />}
                  </div>
                  <p className="text-[11px] text-rose-600/80 mt-1">
                    需上传截图证据，命中同名封禁库将触发自动联动封禁
                  </p>
                </button>
              </div>
            </div>

            {reportCategory === 'normal' ? (
              <div className="space-y-2.5">
                <label className="block text-xs font-bold text-gray-700">违规原因</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    '发布违规/低质内容',
                    '恶意刷屏/广告骚扰',
                    '昵称/头像包含违规信息',
                    '冒充他人或恶意引战',
                    '其他违规行为',
                  ].map((preset) => {
                    const selected = reportReason === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setReportReason(preset);
                          setReportError(null);
                        }}
                        className={`px-3 py-2 rounded-xl text-xs font-semibold text-left border transition-all cursor-pointer flex items-center justify-between gap-1 ${
                          selected
                            ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                            : 'bg-gray-50/70 border-gray-200 text-gray-600 hover:bg-gray-100'
                        }`}
                      >
                        <span className="truncate">{preset}</span>
                        {selected && <Check className="h-3.5 w-3.5 shrink-0 text-indigo-600" />}
                      </button>
                    );
                  })}
                </div>
                {reportReason === '其他违规行为' && (
                  <input
                    type="text"
                    value={reportCustomReason}
                    onChange={(e) => {
                      setReportCustomReason(e.target.value);
                      if (reportError) setReportError(null);
                    }}
                    placeholder="请简述具体违规原因..."
                    className="w-full rounded-xl border border-gray-200 bg-gray-50/70 px-3.5 py-2 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                  />
                )}
              </div>
            ) : (
              <div className="rounded-2xl bg-rose-50/70 border border-rose-200/80 px-3.5 py-3 flex items-start gap-2.5 text-xs text-rose-800">
                <ShieldAlert className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="space-y-1 leading-relaxed">
                  <p className="font-bold">防封禁重开小号检测说明</p>
                  <p className="text-[11px] text-rose-700/90">
                    提交后系统将自动比对封禁档案中的归一化用户名，如核实命中且证据完整，将立即触发联动封禁并写入后台审计日志；如暂未命中同名记录，将自动转交站长人工复核。
                  </p>
                </div>
              </div>
            )}

            {/* Details Input */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-gray-700">
                情况说明
                {reportCategory === 'secondary_ban_evasion' ? (
                  <span className="text-rose-600 ml-1">*（必填：可填写原封禁账号线索或关联特征）</span>
                ) : (
                  <span className="text-gray-400 font-normal ml-1">（选填）</span>
                )}
              </label>
              <textarea
                value={reportDetails}
                onChange={(e) => {
                  setReportDetails(e.target.value);
                  if (reportError) setReportError(null);
                }}
                rows={3}
                placeholder={
                  reportCategory === 'secondary_ban_evasion'
                    ? '请填写原封禁账号昵称线索、发言特征或双方关联证据说明...'
                    : '请补充描述具体的违规时间、场景或相关事实...'
                }
                className="w-full rounded-2xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 resize-none"
              />
            </div>

            {/* Screenshot Evidence Uploader (Cloudinary yuhengge/reports) */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-gray-700 flex items-center gap-1.5">
                  <Camera className="h-3.5 w-3.5 text-indigo-600" />
                  <span>
                    截图证据
                    {reportCategory === 'secondary_ban_evasion' ? (
                      <span className="text-rose-600 ml-1">*（至少上传 1 张）</span>
                    ) : (
                      <span className="text-gray-400 font-normal ml-1">（选填，最多 5 张）</span>
                    )}
                  </span>
                </span>
                <span className="text-[11px] font-mono text-gray-400">{reportEvidenceUrls.length}/5</span>
              </div>

              {reportEvidenceUrls.length < 5 && (
                <ImageUploader
                  scene="report"
                  folder="yuhengge/reports"
                  enableCrop={false}
                  multiple={true}
                  allowUrlInput={false}
                  maxOutputDim={1600}
                  label="上传证据截图（将安全托管至云端图床）"
                  onUploadSuccess={(secureUrl) => {
                    if (!isPersistedImageUrl(secureUrl)) return;
                    setReportEvidenceUrls((prev) => {
                      if (prev.includes(secureUrl) || prev.length >= 5) return prev;
                      return [...prev, secureUrl];
                    });
                    if (reportError) setReportError(null);
                  }}
                />
              )}

              {reportEvidenceUrls.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 pt-1">
                  {reportEvidenceUrls.map((url, idx) => (
                    <div
                      key={`${url}-${idx}`}
                      className="relative aspect-square rounded-xl overflow-hidden border border-gray-200 bg-gray-50 group"
                    >
                      <img
                        src={getDisplayImageUrl(url, { width: 240, height: 240, crop: 'fill', quality: 'auto:good' })}
                        alt={`举报证据 ${idx + 1}`}
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                      <button
                        type="button"
                        disabled={reportSubmitting}
                        onClick={() =>
                          setReportEvidenceUrls((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="absolute top-1 right-1 p-1 rounded-full bg-black/65 text-white hover:bg-rose-600 transition-colors cursor-pointer"
                        title="移除此截图"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {reportError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-semibold text-rose-700 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{reportError}</span>
              </div>
            )}

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                disabled={reportSubmitting}
                onClick={() => {
                  setShowReportModal(false);
                  setReportError(null);
                }}
                className="flex-1 py-3 px-4 bg-gray-50 hover:bg-gray-100 text-gray-700 font-bold rounded-2xl text-xs transition-colors border border-gray-100 cursor-pointer disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={reportSubmitting}
                className="flex-1 py-3 px-4 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-2xl text-xs transition-colors shadow-md shadow-rose-600/15 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {reportSubmitting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在提交核查...
                  </>
                ) : (
                  <>
                    <Flag className="h-3.5 w-3.5" />
                    确认提交举报
                  </>
                )}
              </button>
            </div>
          </motion.form>
        </motion.div>
      )}
      </AnimatePresence>
    </motion.div>
  );
}
