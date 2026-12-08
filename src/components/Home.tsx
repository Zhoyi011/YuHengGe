import React, { useState, useEffect } from 'react';
import * as supabaseDb from '../lib/supabaseDb';
import { Post, AppUser, Announcement, StoryBounty, CPVoteTheme, UserStreak, BountyClaim } from '../types';
import { Search, PenTool, LayoutGrid, List, Heart, Calendar, User as UserIcon, BookOpen, AlertCircle, Eye, EyeOff, Bookmark, Tag, SlidersHorizontal, Check, X, Megaphone, Sparkles, Star, Flame, Trophy, TrendingUp, Plus, ChevronRight, HelpCircle, Send, Award, Gift, Clock, Ban, ShieldCheck, RefreshCw } from 'lucide-react';
import { searchMatches } from '../utils/chineseConverter';
import ImageWrapper from './ImageWrapper';
import { motion, AnimatePresence } from 'motion/react';
import AuthorDirectory from './AuthorDirectory';
import { evaluateUserAchievements } from '../utils/readingTime';
import { performDailyCheckIn, getLocalDateString } from '../utils/checkInHelper';
import BooklistsSection from './BooklistsSection';
import ConfirmModal from './ConfirmModal';
import { showAppToast } from '../utils/toast';
import { safeLocalStorage } from '../utils/safeStorage';
import { detectPlatformEnvironment, isSafeHttpUrl, openExternalUrl } from '../utils/platform';
import { useR18Privacy } from '../utils/r18Privacy';
import { getDisplayImageUrl } from '../utils/imageUtils';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { isMinorFromBirthday, isR18FilterEnabledForUser } from '../utils/ageCompliance';
import {
  getCachedActiveCampaignEvents,
  getCachedActiveCpPoll,
  getCachedAnnouncements,
  getCachedFollowingIds,
  getCachedHomePosts,
  getCachedR18AuthorIds,
  getCachedR18AuthorIdsSync,
  getCachedStoryBounties,
  getCachedTopFans,
  getCachedUserStreak,
  getHomePostsCacheVersion,
  setCachedActiveCampaignEvents,
  setCachedActiveCpPoll,
  setCachedStoryBounties,
  setCachedUserStreak,
} from '../utils/dataCache';

export type QueryWithCacheFn = <T>(
  cacheKey: string,
  conditions: Record<string, unknown>,
  fetcher: () => Promise<T>,
  options?: { ttlMs?: number; forceRefresh?: boolean }
) => Promise<T>;

interface HomeProps {
  user: AppUser | null;
  onNavigate: (route: string) => void;
  onSelectPost: (postId: string) => void;
  onSelectAuthor?: (authorId: string) => void;
  queryWithCache?: QueryWithCacheFn;
}

import { TAG_CATEGORIES, AVAILABLE_TAGS } from '../utils/tagConstants';

type SortOption = 'latest' | 'non-r18' | 'r18' | 'following' | 'hottest' | 'likes' | 'collects';

export default function Home({ user, onNavigate, onSelectPost, onSelectAuthor, queryWithCache }: HomeProps) {
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [feedLimit, setFeedLimit] = useState(15);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // 400ms search input debounce to eliminate unnecessary calculation/queries
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 400);
    return () => clearTimeout(timer);
  }, [search]);

  // Advanced features state
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [blacklistTags, setBlacklistTags] = useState<string[]>([]);
  const [tagModalMode, setTagModalMode] = useState<'include' | 'exclude'>('include');
  const [showTagModal, setShowTagModal] = useState(false);
  const [tagSearchQuery, setTagSearchQuery] = useState('');
  const [activeTagTab, setActiveTagTab] = useState<string>('全部');
  const [followingIds, setFollowingIds] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<SortOption>('latest');
  
  // Announcements and local closed ones
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [closedAnnouncementIds, setClosedAnnouncementIds] = useState<string[]>([]);

  // Community tab & features states
  const [homeTab, setHomeTab] = useState<'posts' | 'community' | 'authors'>('posts');
  
  // 1. Reading Check-in (User Streak)
  const [streakInfo, setStreakInfo] = useState<UserStreak | null>(null);
  const [checkingIn, setCheckingIn] = useState(false);

  // 2. CP Monthly Theme Poll
  const [cpPoll, setCpPoll] = useState<CPVoteTheme | null>(null);
  const [votingId, setVotingId] = useState<string | null>(null);

  // 3. Story Bounties
  const [bounties, setBounties] = useState<StoryBounty[]>([]);
  const [showBountyModal, setShowBountyModal] = useState(false);
  const [newBountyTitle, setNewBountyTitle] = useState('');
  const [newBountyDesc, setNewBountyDesc] = useState('');
  const [newBountyPoints, setNewBountyPoints] = useState(50);
  const [bountySubmitting, setBountySubmitting] = useState(false);
  
  // Bounty Claims
  const [claimingBountyId, setClaimingBountyId] = useState<string | null>(null);
  const [claimTitle, setClaimTitle] = useState('');
  const [claimLink, setClaimLink] = useState('');
  const [claimComment, setClaimComment] = useState('');
  const [claimSubmitting, setClaimSubmitting] = useState(false);
  const [pendingDeleteBountyId, setPendingDeleteBountyId] = useState<string | null>(null);
  const [deletingBounty, setDeletingBounty] = useState(false);

  useOverlayBackHandler(showTagModal, () => setShowTagModal(false), { closeOnEscape: true });
  useOverlayBackHandler(
    showBountyModal,
    () => {
      if (!bountySubmitting) setShowBountyModal(false);
    },
    { closeOnEscape: true }
  );
  useOverlayBackHandler(
    Boolean(claimingBountyId),
    () => {
      if (!claimSubmitting) setClaimingBountyId(null);
    },
    { closeOnEscape: true }
  );

  // 4. Reader Fan List & Trending
  const [topFansList, setTopFansList] = useState<{ userId: string; username: string; avatar: string; score: number }[]>([]);

  // 5. Campaign & Official Events
  const [campaignEvents, setCampaignEvents] = useState<any[]>([]);
  const [refreshingPosts, setRefreshingPosts] = useState(false);
  const [postsRefreshTick, setPostsRefreshTick] = useState(0);
  const [r18AuthorIds, setR18AuthorIds] = useState<string[]>(() => getCachedR18AuthorIdsSync() || []);
  const [r18AuthorsLoaded, setR18AuthorsLoaded] = useState<boolean>(() => Boolean(getCachedR18AuthorIdsSync()));

  // Load bounded published posts + R18-tagged author directory IDs in parallel
  useEffect(() => {
    let cancelled = false;
    const isManualRefresh = postsRefreshTick > 0;
    if (isManualRefresh) {
      setRefreshingPosts(true);
    } else if (posts.length === 0) {
      setLoading(true);
    }

    const loadPostsPromise = queryWithCache
      ? queryWithCache(
          'home_posts',
          {
            collection: 'posts',
            status: 'published',
            orderBy: 'createdAt',
            feedLimit,
            cacheVersion: getHomePostsCacheVersion(),
          },
          () => getCachedHomePosts(feedLimit, isManualRefresh),
          { ttlMs: 3 * 60 * 1000, forceRefresh: isManualRefresh }
        )
      : getCachedHomePosts(feedLimit, isManualRefresh);

    const loadR18IdsPromise = getCachedR18AuthorIds(isManualRefresh).catch(() => [] as string[]);

    Promise.all([loadPostsPromise, loadR18IdsPromise])
      .then(([{ posts: loadedPosts }, loadedR18Ids]) => {
        if (cancelled) return;
        setPosts(loadedPosts);
        setR18AuthorIds(loadedR18Ids);
        setR18AuthorsLoaded(true);
      })
      .catch((error) => {
        if (!cancelled) {
          console.warn("Failed loading posts:", error);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
          setRefreshingPosts(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [feedLimit, postsRefreshTick]);

  // Keep R18-tagged author IDs synchronized if an author updates their tag
  useEffect(() => {
    const handleUserUpdated = () => {
      getCachedR18AuthorIds(true)
        .then((ids) => {
          setR18AuthorIds(ids);
          setR18AuthorsLoaded(true);
        })
        .catch(() => {});
    };
    window.addEventListener('yuhengge:user-updated', handleUserUpdated);
    return () => {
      window.removeEventListener('yuhengge:user-updated', handleUserUpdated);
    };
  }, []);

  // Lazy-fetch followed author IDs only when user chooses "关注作者优先" sort
  useEffect(() => {
    if (!user?.uid || sortBy !== 'following') {
      if (!user) setFollowingIds([]);
      return;
    }
    let cancelled = false;
    getCachedFollowingIds(user.uid)
      .then((ids) => {
        if (!cancelled) setFollowingIds(ids);
      })
      .catch((error) => {
        console.error("Failed to load following in Home:", error);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.uid, sortBy]);

  // Fetch cached active system announcements (5-min TTL)
  useEffect(() => {
    try {
      const closed = safeLocalStorage.getItem('closed_announcements');
      if (closed) {
        setClosedAnnouncementIds(JSON.parse(closed));
      }
    } catch (e) {
      console.error(e);
    }

    let cancelled = false;
    getCachedAnnouncements()
      .then((loaded) => {
        if (!cancelled) setAnnouncements(loaded);
      })
      .catch((error) => {
        console.error("Failed to load announcements in Home:", error);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleCloseAnnouncement = (id: string) => {
    const updated = [...closedAnnouncementIds, id];
    setClosedAnnouncementIds(updated);
    try {
      safeLocalStorage.setItem('closed_announcements', JSON.stringify(updated));
    } catch (e) {
      console.error(e);
    }
  };

  // ==========================================
  // COMMUNITY HUB & INTERACTIVE ENGINE LOGIC
  // ==========================================
  // 1. Lazy-load User Streak only when Community tab is open (5-min cache)
  useEffect(() => {
    if (!user?.uid) {
      setStreakInfo(null);
      return;
    }
    if (homeTab !== 'community') return;
    let cancelled = false;
    getCachedUserStreak(user.uid)
      .then((streak) => {
        if (!cancelled) setStreakInfo(streak);
      })
      .catch((error) => {
        console.error("Failed to load streakInfo:", error);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.uid, homeTab]);

  // Synchronize achievement badges once per 12h persisted cooldown
  useEffect(() => {
    if (!user?.uid) return;
    evaluateUserAchievements(user.uid, user.username)
      .catch(err => console.warn("Failed syncing achievements on mount:", err));
  }, [user?.uid]);

  // Streak Check-In action
  const handleCheckIn = async () => {
    if (!user) {
      showAppToast("请先登录再参与每日阅读打卡。", "warning");
      return;
    }
    setCheckingIn(true);
    try {
      const res = await performDailyCheckIn(user);
      if (res.success) {
        const todayStr = getLocalDateString(0);
        const updatedStreak: UserStreak = {
          id: user.uid,
          userId: user.uid,
          username: user.username,
          streakCount: res.streakDays,
          lastCheckedIn: todayStr,
          history: Array.from(new Set([...(streakInfo?.history || []), todayStr])),
          badges: res.badges,
          updatedAt: new Date().toISOString(),
        };
        setStreakInfo(updatedStreak);
        setCachedUserStreak(user.uid, updatedStreak);
      }
      showAppToast(res.message, res.success ? "success" : "info");
    } catch (error: any) {
      console.error("Check-in failed:", error);
      showAppToast("打卡失败: " + (error?.message || "网络异常，请重试"), "error");
    } finally {
      setCheckingIn(false);
    }
  };

  // 2. Cached CP Poll (lazy-loaded only when community tab is active)
  const pollSeedAttemptedRef = React.useRef(false);
  useEffect(() => {
    if (homeTab !== 'community') return;
    let cancelled = false;

    getCachedActiveCpPoll()
      .then(async (activePoll) => {
        if (cancelled) return;
        if (activePoll) {
          setCpPoll(activePoll);
        } else if (!pollSeedAttemptedRef.current && user?.role === 'owner') {
          pollSeedAttemptedRef.current = true;
          const defaultPollId = 'monthly_theme_june_2026';
          const defaultPoll: Omit<CPVoteTheme, 'id'> = {
            title: '本月最虐CP Pick榜 💔',
            description: '本月主题：宿命对立与爱恨纠葛。谁才是你心中最意难平的同人CP？快为你心爱的CP投上宝贵的一票，前两名将获得全站特别推荐位！',
            isActive: true,
            candidates: [
              { id: 'cand_1', title: '【魔尊 × 仙尊】 苍溟 & 叶清歌', name: '【魔尊 × 仙尊】 苍溟 & 叶清歌', subTitle: '高冷仙尊为苍生断念，偏执魔尊囚爱百年：“若毁这诸天能换你回头，吾愿万劫不复。”', description: '高冷仙尊为苍生断念，偏执魔尊囚爱百年：“若毁这诸天能换你回头，吾愿万劫不复。”', votes: 124, votesCount: 124, voters: [] },
              { id: 'cand_2', title: '【双向卧底】 萧凛 & 陆言安', name: '【双向卧底】 萧凛 & 陆言安', subTitle: '身处深渊，心向微光。他们在刀刃上跳舞，在黑夜中紧拥：“下辈子，我们干干净净地相爱。”', description: '身处深渊，心向微光。他们在刀刃上跳舞，在黑夜中紧拥：“下辈子，我们干干净净地相爱。”', votes: 98, votesCount: 98, voters: [] },
              { id: 'cand_3', title: '【病娇年下】 顾小野 & 傅廷深', name: '【病娇年下】 顾小野 & 傅廷深', subTitle: '“傅先生，既然不能做你唯一的玫瑰，那就做刺入你骨血的荆棘吧。”', description: '“傅先生，既然不能做你唯一的玫瑰，那就做刺入你骨血的荆棘吧。”', votes: 145, votesCount: 145, voters: [] }
            ],
            createdAt: new Date().toISOString()
          };
          try {
            const seededPoll = await supabaseDb.upsertCpPoll({ id: defaultPollId, ...defaultPoll });
            if (!cancelled) {
              setCpPoll(seededPoll);
            }
            setCachedActiveCpPoll(seededPoll);
          } catch (err) {
            console.error("Failed to seed CP poll:", err);
          }
        }
      })
      .catch((error) => {
        console.error("Failed to load CP Polls:", error);
      });

    return () => {
      cancelled = true;
    };
  }, [homeTab, user?.role]);

  // Handle CP Vote
  const handleVoteCP = async (candidateId: string) => {
    if (!user) {
      showAppToast("请先登录再参与投票。", "warning");
      return;
    }
    if (!cpPoll) return;

    try {
      const hasVotedInDoc = cpPoll.candidates.some(cand => cand.voters && cand.voters.includes(user.uid));
      if (hasVotedInDoc) {
        showAppToast("您本月已经投过票啦！每个主题限投一票。💖", "warning");
        return;
      }

      const alreadyVoted = await supabaseDb.hasVotedInCpPoll(cpPoll.id, user.uid);
      if (alreadyVoted) {
        showAppToast("您本月已经投过票啦！每个主题限投一票。💖", "warning");
        return;
      }

      setVotingId(candidateId);

      const updatedCandidates = await supabaseDb.castCpVoteRpc(cpPoll.id, candidateId, user.username);
      const nextPoll: CPVoteTheme = { ...cpPoll, candidates: updatedCandidates };
      setCpPoll(nextPoll);
      setCachedActiveCpPoll(nextPoll);

      showAppToast("投票成功！感谢您为您喜爱的同人CP助力！🎉", "success");
    } catch (err: any) {
      console.error("Voting failed:", err);
      showAppToast("投票失败: " + (err?.message || "网络异常，请重试"), "error");
    } finally {
      setVotingId(null);
    }
  };

  // 3. Cached Story Bounties (lazy-loaded when community tab is active)
  useEffect(() => {
    if (homeTab !== 'community') return;
    let cancelled = false;
    getCachedStoryBounties()
      .then((loaded) => {
        if (!cancelled) setBounties(loaded);
      })
      .catch((error) => {
        console.error("Failed to load story bounties:", error);
      });
    return () => {
      cancelled = true;
    };
  }, [homeTab]);

  // 5. Cached Active Campaign Events (lazy-loaded when community tab is active)
  useEffect(() => {
    if (homeTab !== 'community') return;
    let cancelled = false;
    getCachedActiveCampaignEvents()
      .then((loaded) => {
        if (!cancelled) setCampaignEvents(loaded);
      })
      .catch((error) => {
        console.warn("Failed to load campaign events:", error);
      });
    return () => {
      cancelled = true;
    };
  }, [homeTab]);

  const handleJoinCampaign = async (eventId: string, currentParticipants: string[] = []) => {
    if (!user) {
      showAppToast("请先登录再报名参与活动。", "warning");
      return;
    }

    if (currentParticipants.includes(user.uid)) {
      showAppToast("您已经报名参与这个活动啦！快行动起来吧 ✨", "info");
      return;
    }

    try {
      const res = await supabaseDb.joinCampaignEventRpc(eventId);
      setCampaignEvents((prev) => {
        const next = prev.map((evt) =>
          evt.id === eventId
            ? {
                ...evt,
                participants: res.participants,
                participantCount: res.participantCount,
              }
            : evt
        );
        setCachedActiveCampaignEvents(next);
        return next;
      });
      showAppToast("报名成功！快去更新博文或阅读打卡挑战自己吧！🎁", "success");
    } catch (err: any) {
      console.error("Failed to register for campaign event:", err);
      showAppToast("报名失败: " + err.message, "error");
    }
  };

  // Create new bounty
  const handleCreateBounty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!newBountyTitle.trim() || !newBountyDesc.trim()) {
      showAppToast("请输入求文主题与详细描述。", "warning");
      return;
    }

    setBountySubmitting(true);
    try {
      const bountyData: Omit<StoryBounty, 'id'> = {
        userId: user.uid,
        username: user.username,
        avatar: user.avatar,
        title: newBountyTitle,
        description: newBountyDesc,
        rewardAmount: Number(newBountyPoints),
        status: 'open',
        claims: [],
        createdAt: new Date().toISOString()
      };

      const created = await supabaseDb.createStoryBounty(bountyData);
      setBounties((prev) => {
        const next = [created, ...prev];
        setCachedStoryBounties(next);
        return next;
      });

      setNewBountyTitle('');
      setNewBountyDesc('');
      setNewBountyPoints(50);
      setShowBountyModal(false);
      showAppToast("发布求文悬赏成功！期待优秀的作者们接单~ 🎨", "success");
    } catch (err) {
      console.error("Failed to post bounty:", err);
      showAppToast("发布失败，请重试。", "error");
    } finally {
      setBountySubmitting(false);
    }
  };

  // Submit Claim to Bounty
  const handleSubmitClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !claimingBountyId) return;
    if (!claimTitle.trim() || !claimComment.trim()) {
      showAppToast("请输入应征作品标题与简短自荐语。", "warning");
      return;
    }

    setClaimSubmitting(true);
    try {
      const targetBounty = bounties.find(b => b.id === claimingBountyId);
      if (!targetBounty) return;

      const newClaim: BountyClaim = {
        id: `claim_${Date.now()}`,
        userId: user.uid,
        username: user.username,
        avatar: user.avatar,
        storyTitle: claimTitle,
        storyLink: claimLink,
        comment: claimComment,
        isAccepted: false,
        createdAt: new Date().toISOString()
      };

      const updatedClaims = [...(targetBounty.claims || []), newClaim];
      await supabaseDb.updateStoryBounty(claimingBountyId, {
        claims: updatedClaims
      });

      setBounties((prev) => {
        const next = prev.map((b) => (b.id === claimingBountyId ? { ...b, claims: updatedClaims } : b));
        setCachedStoryBounties(next);
        return next;
      });

      setClaimTitle('');
      setClaimLink('');
      setClaimComment('');
      setClaimingBountyId(null);
      showAppToast("提交接单应征成功！已通知发布人进行审核评选。✨", "success");
    } catch (err) {
      console.error("Failed to submit claim:", err);
      showAppToast("接单失败，请重试。", "error");
    } finally {
      setClaimSubmitting(false);
    }
  };

  // Accept a Claim
  const handleAcceptClaim = async (bountyId: string, claimId: string) => {
    if (!user) return;
    const bounty = bounties.find(b => b.id === bountyId);
    if (!bounty) return;

    if (bounty.userId !== user.uid && user.role !== 'owner') {
      showAppToast("只有该悬赏的发布者可以选定中选作品。", "warning");
      return;
    }

    try {
      const updatedClaims = bounty.claims.map(c => {
        if (c.id === claimId) {
          return { ...c, isAccepted: true };
        }
        return c;
      });

      await supabaseDb.updateStoryBounty(bountyId, {
        claims: updatedClaims,
        status: 'claimed'
      });

      setBounties((prev) => {
        const next = prev.map((b) =>
          b.id === bountyId ? { ...b, claims: updatedClaims, status: 'claimed' as const } : b
        );
        setCachedStoryBounties(next);
        return next;
      });

      showAppToast("成功选定并揭榜！悬赏任务已圆满达成！🎉", "success");
    } catch (err) {
      console.error("Failed to accept claim:", err);
      showAppToast("操作失败，请重试。", "error");
    }
  };

  // Delete a Bounty (only creator or owner)
  const handleDeleteBounty = (bountyId: string) => {
    if (!user) return;
    setPendingDeleteBountyId(bountyId);
  };

  const confirmDeleteBounty = async () => {
    if (!user || !pendingDeleteBountyId) return;
    const targetId = pendingDeleteBountyId;
    setDeletingBounty(true);
    try {
      await supabaseDb.deleteStoryBounty(targetId);
      setBounties((prev) => {
        const next = prev.filter((b) => b.id !== targetId);
        setCachedStoryBounties(next);
        return next;
      });
      setPendingDeleteBountyId(null);
    } catch (err) {
      console.error("Failed to delete bounty:", err);
    } finally {
      setDeletingBounty(false);
    }
  };

  // 4. Cached Top Fans leaderboard (lazy-fetched once per 5-min TTL when community tab opens, instead of unbounded comments onSnapshot)
  useEffect(() => {
    if (homeTab !== 'community') return;
    let cancelled = false;
    getCachedTopFans()
      .then((list) => {
        if (!cancelled) {
          setTopFansList(list);
        }
      })
      .catch((error) => {
        console.error("Failed to compile fan leaderboard:", error);
      });
    return () => {
      cancelled = true;
    };
  }, [homeTab]);

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 5) return '深夜好 🌌';
    if (hour < 12) return '早安 🌅';
    if (hour < 17) return '下午好 ☕';
    return '晚上好 🌃';
  };

  const isMinorLocked = isMinorFromBirthday(user?.birthday);
  const filterR18Active = isR18FilterEnabledForUser(user); // defaults to true
  const r18AuthorIdSet = React.useMemo(() => new Set(r18AuthorIds), [r18AuthorIds]);
  const { autoBlurR18, setAutoBlurR18 } = useR18Privacy();

  useEffect(() => {
    if (isMinorLocked && !autoBlurR18) {
      setAutoBlurR18(true);
    }
  }, [isMinorLocked, autoBlurR18, setAutoBlurR18]);

  useEffect(() => {
    if (filterR18Active && sortBy === 'r18') {
      setSortBy('latest');
    }
  }, [filterR18Active, sortBy]);

  // Recommended posts (within the last 48 hours, respecting R18 post & R18 author filtering)
  const recommendedPosts = posts.filter((post) => {
    if (!post.isRecommended || !post.recommendedAt) return false;
    const recommendedTime = new Date(post.recommendedAt).getTime();
    const nowTime = new Date().getTime();
    const hoursDiff = (nowTime - recommendedTime) / (1000 * 60 * 60);
    if (hoursDiff > 48) return false;

    // Respect R18 filter (both R18 posts and posts by R18-tagged authors)
    if (filterR18Active && (!r18AuthorsLoaded || post.isR18 || r18AuthorIdSet.has(post.authorId))) {
      return false;
    }
    if (sortBy === 'non-r18' && (post.isR18 || r18AuthorIdSet.has(post.authorId))) return false;

    // Must be published
    if (post.status !== 'published') return false;

    return true;
  });

  // Apply filtering and sorting dynamically
  const filteredPosts = posts
    .filter((post) => {
      // 1. R18 level restriction (both R18 posts and creators tagged as R18)
      if (filterR18Active && (!r18AuthorsLoaded || post.isR18 || r18AuthorIdSet.has(post.authorId))) {
        return false;
      }

      // If the selected mode is "non-r18" (正常博文), we strictly filter out R18 posts & R18-tagged authors
      if (sortBy === 'non-r18' && (post.isR18 || r18AuthorIdSet.has(post.authorId))) {
        return false;
      }

      // If the selected mode is "r18" (R18特区), we strictly filter out !post.isR18 (only show R18 posts)
      if (sortBy === 'r18' && !post.isR18) {
        return false;
      }

      // 2. Scheduled posts check (Only author or admin can view future posts before release time)
      if (post.publishAt) {
        const isFuture = new Date(post.publishAt) > new Date();
        if (isFuture) {
          const isPostAuthor = user && post.authorId === user.uid;
          const isSiteAdmin = user && user.role === 'owner';
          if (!isPostAuthor && !isSiteAdmin) {
            return false;
          }
        }
      }

      // 3. Category/Tag selection (Multi-selection intersection search)
      if (selectedTags.length > 0) {
        const matchAll = selectedTags.every((t) => post.tags && post.tags.includes(t));
        if (!matchAll) return false;
      }

      // 4. Blacklist / Avoidance Tags (Strict exclusion: any post containing blacklisted tag is excluded)
      if (blacklistTags.length > 0) {
        const hasBlacklistedTag = post.tags && post.tags.some((t) => blacklistTags.includes(t));
        if (hasBlacklistedTag) return false;
      }

      // 5. Input search query & 6-digit shortId direct lookup (using debounced search)
      const trimmedSearch = debouncedSearch.trim();
      const isShortIdMatch = post.shortId && (
        post.shortId === trimmedSearch || 
        `#${post.shortId}` === trimmedSearch
      );

      return (
        isShortIdMatch ||
        searchMatches(debouncedSearch, post.title) ||
        searchMatches(debouncedSearch, post.authorName) ||
        searchMatches(debouncedSearch, post.content) ||
        (post.tags && post.tags.some(t => searchMatches(debouncedSearch, t)))
      );
    })
    .sort((a, b) => {
      // Followed authors priority sort
      if (sortBy === 'following') {
        const aFollowed = followingIds.includes(a.authorId) ? 1 : 0;
        const bFollowed = followingIds.includes(b.authorId) ? 1 : 0;
        if (aFollowed !== bFollowed) {
          return bFollowed - aFollowed;
        }
        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      }

      // Apply multi-sort rules dynamically on the client side
      if (sortBy === 'hottest') {
        return (b.views || 0) - (a.views || 0);
      }
      if (sortBy === 'likes') {
        return (b.likes || 0) - (a.likes || 0);
      }
      if (sortBy === 'collects') {
        return (b.collects || 0) - (a.collects || 0);
      }
      // Fallback/Default latest
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    });

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-8 text-left">
      {/* System Announcements */}
      <AnimatePresence>
      {announcements.filter(ann => !closedAnnouncementIds.includes(ann.id)).map((ann) => (
        <motion.div
          key={ann.id}
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, height: 0, marginBottom: 0 }}
          transition={{ duration: 0.2 }}
          className="mb-5 sm:mb-6 bg-indigo-50/60 border border-indigo-100 rounded-2xl p-4 shadow-3xs flex gap-3.5 relative overflow-hidden group"
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600 shrink-0">
            <Megaphone className="h-5 w-5" />
          </div>
          <div className="flex-grow pr-6 space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] text-indigo-700 font-bold font-sans">
                系统公告
              </span>
              <span aria-hidden="true" className="text-gray-300">·</span>
              <span className="text-[10px] text-gray-400 font-mono">
                {new Date(ann.createdAt).toLocaleDateString()}
              </span>
            </div>
            <h4 className="text-sm font-bold text-gray-900 font-display break-words">{ann.title}</h4>
            <p className="text-xs text-gray-600 leading-relaxed font-sans whitespace-pre-wrap break-words">{ann.content}</p>
          </div>
          <button
            onClick={() => handleCloseAnnouncement(ann.id)}
            className="absolute top-3 right-3 p-1.5 text-gray-400 hover:text-gray-655 hover:bg-gray-100 rounded-lg transition-all cursor-pointer"
            title="关闭公告"
          >
            <X className="h-4 w-4" />
          </button>
        </motion.div>
      ))}
      </AnimatePresence>

      {/* Greetings area */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6 sm:mb-8 bg-gradient-to-r from-indigo-50/60 to-purple-50/20 p-4 sm:p-6 rounded-2xl border border-indigo-100/30"
      >
        <div className="min-w-0">
          <h2 className="font-display text-xl sm:text-2xl font-bold text-gray-900 tracking-tight flex flex-wrap items-center gap-2">
            {getGreeting()}，{user?.username || '朗读者'}
          </h2>
          <p className="text-gray-500 text-xs mt-1 leading-normal">
            今天也是绝佳的阅读日。让纸墨心香、同人与真知灼见治愈和指引心灵。
          </p>
        </div>

        {user && (user.role === 'author' || user.role === 'owner') && (
          <button
            onClick={() => onNavigate('write')}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-indigo-600 text-white hover:bg-indigo-500 rounded-xl text-xs font-semibold shadow-sm hover:shadow transition-all group shrink-0 cursor-pointer whitespace-nowrap w-full sm:w-auto"
          >
            <PenTool className="h-4 w-4 group-hover:rotate-12 transition-transform" />
            开始落笔写文
          </button>
        )}

        {user && user.role === 'reader' && (
          <button
            onClick={() => onNavigate('profile')}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100 rounded-xl text-xs font-semibold shadow-sm hover:shadow transition-all group shrink-0 cursor-pointer whitespace-nowrap w-full sm:w-auto"
          >
            <PenTool className="h-4 w-4 group-hover:rotate-12 transition-transform text-amber-600" />
            申请成为专栏作者 🖋️
          </button>
        )}
      </motion.div>

      {/* Station Master Recommended Section */}
      {recommendedPosts.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, delay: 0.05 }}
          className="mb-6 sm:mb-8 p-4 sm:p-6 bg-gradient-to-br from-amber-50/40 via-amber-50/15 to-transparent border border-amber-200/50 rounded-2xl shadow-3xs"
        >
          <div className="flex flex-wrap items-center gap-2 mb-4">
            <div className="h-6 w-6 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <Sparkles className="h-4 w-4 text-amber-600" />
            </div>
            <h3 className="font-display font-bold text-sm sm:text-base text-amber-950 tracking-tight flex items-center gap-1.5">
              站长亲自推荐 🌟
            </h3>
            <span className="text-[11px] text-amber-800 font-semibold">
              · 精选博文限时特推 48 小时
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {recommendedPosts.map((post) => {
              const coverImg = post.coverImage || (post.images && post.images.length > 0 ? post.images[0] : undefined);
              const cleanSummary = post.content
                ? post.content.replace(/[#*`[\]]/g, '').slice(0, 100) + '...'
                : '暂无文章摘要';
              
              return (
                <div
                  key={post.id}
                  onClick={() => onSelectPost(post.id)}
                  className="group relative flex gap-4 bg-white p-4 rounded-xl border border-amber-100/60 shadow-3xs hover:shadow-2xs transition-all duration-300 cursor-pointer overflow-hidden"
                >
                  <div className="absolute top-0 right-0 h-10 w-10 flex items-center justify-center overflow-hidden pointer-events-none">
                    <div className="absolute rotate-45 bg-amber-500 text-[8px] text-white font-extrabold py-0.5 px-4 translate-x-2.5 -translate-y-2.5">
                      推荐
                    </div>
                  </div>

                  {coverImg && (
                    <div className="h-16 w-16 sm:h-20 sm:w-20 rounded-lg overflow-hidden shrink-0 border border-gray-100">
                      <ImageWrapper
                        src={coverImg}
                        alt={post.title}
                        width={200}
                        isR18={post.isR18}
                        blurVariant="compact"
                        enableLightbox={false}
                        className="h-full w-full object-cover object-center transition-transform duration-500 group-hover:scale-105"
                        placeholderClassName="w-full h-full"
                      />
                    </div>
                  )}

                  <div className="flex-grow space-y-1 text-left min-w-0 pr-4">
                    <h4 className="font-display font-bold text-gray-900 group-hover:text-indigo-600 transition-colors line-clamp-1 text-xs sm:text-sm leading-snug flex items-center gap-1">
                      {post.isR18 && (
                        <span className="shrink-0 bg-rose-100 text-rose-700 text-[8px] font-extrabold px-1 rounded uppercase font-mono">
                          R18
                        </span>
                      )}
                      <span>{post.title}</span>
                    </h4>
                    <p className="text-gray-500 text-[11px] leading-relaxed line-clamp-2">
                      {cleanSummary}
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <span className="text-[10px] font-semibold text-gray-655">
                        {post.authorName}
                      </span>
                      <span className="text-[9px] text-amber-600 font-medium">
                        推荐于 {post.recommendedAt ? new Date(post.recommendedAt).toLocaleDateString() : '近日'}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </motion.div>
      )}

      {/* Home Navigation Tabs Switcher with shared Framer Motion layoutId underline */}
      <div className="flex gap-4 sm:gap-6 border-b border-gray-100 mb-6 sm:mb-8 mt-4 shrink-0 overflow-x-auto scrollbar-none">
        <button
          onClick={() => setHomeTab('posts')}
          className={`pb-3 text-xs sm:text-sm font-bold transition-colors px-1 relative cursor-pointer shrink-0 whitespace-nowrap min-h-[44px] flex items-center ${
            homeTab === 'posts'
              ? 'text-indigo-600 font-extrabold'
              : 'text-gray-400 hover:text-gray-700'
          }`}
        >
          <div className="flex items-center gap-1.5 sm:gap-2">
            <BookOpen className="h-4 w-4" />
            <span>精选作品专区</span>
          </div>
          {homeTab === 'posts' && (
            <motion.div
              layoutId="home-tab-indicator"
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-indigo-600 rounded-full"
            />
          )}
        </button>
        <button
          onClick={() => setHomeTab('community')}
          className={`pb-3 text-xs sm:text-sm font-bold transition-colors px-1 relative cursor-pointer shrink-0 whitespace-nowrap min-h-[44px] flex items-center ${
            homeTab === 'community'
              ? 'text-indigo-600 font-extrabold'
              : 'text-gray-400 hover:text-gray-700'
          }`}
        >
          <div className="flex items-center gap-1.5 sm:gap-2">
            <Sparkles className="h-4 w-4 text-indigo-500" />
            <span>同人互动广场</span>
            <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md text-[9px] font-black bg-indigo-50 text-indigo-700">
              HOT
            </span>
          </div>
          {homeTab === 'community' && (
            <motion.div
              layoutId="home-tab-indicator"
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-indigo-600 rounded-full"
            />
          )}
        </button>
        <button
          onClick={() => setHomeTab('authors')}
          className={`pb-3 text-xs sm:text-sm font-bold transition-colors px-1 relative cursor-pointer shrink-0 whitespace-nowrap min-h-[44px] flex items-center ${
            homeTab === 'authors'
              ? 'text-indigo-600 font-extrabold'
              : 'text-gray-400 hover:text-gray-700'
          }`}
        >
          <div className="flex items-center gap-1.5 sm:gap-2">
            <UserIcon className="h-4 w-4 text-indigo-500" />
            <span>创作者名录 / 搜索</span>
            <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md text-[9px] font-black bg-indigo-50 text-indigo-700">
              NEW
            </span>
          </div>
          {homeTab === 'authors' && (
            <motion.div
              layoutId="home-tab-indicator"
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-indigo-600 rounded-full"
            />
          )}
        </button>
      </div>

      {homeTab === 'posts' && (
        <>
          {/* Category Tags & Blacklist selection bar */}
          <div className="mb-8 bg-white p-5 rounded-2xl border border-gray-100 shadow-2xs space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Tag className="h-4 w-4 text-indigo-500" />
                <span className="text-xs font-bold text-gray-900 font-display">题材筛选与避雷过滤</span>
              </div>
              {(selectedTags.length > 0 || blacklistTags.length > 0) && (
                <button
                  onClick={() => {
                    setSelectedTags([]);
                    setBlacklistTags([]);
                  }}
                  className="text-[10px] font-bold text-indigo-600 hover:text-indigo-500 hover:underline cursor-pointer"
                >
                  重置全部 ({selectedTags.length + blacklistTags.length})
                </button>
              )}
            </div>

            {/* Selected Include & Exclude tags preview */}
            {(selectedTags.length > 0 || blacklistTags.length > 0) ? (
              <div className="space-y-2 p-3 bg-gray-50/50 rounded-xl border border-gray-100">
                {selectedTags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-bold text-indigo-600 mr-1 flex items-center gap-1">
                      <Check className="h-3 w-3" /> 包含题材:
                    </span>
                    {selectedTags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-bold border border-indigo-100/60"
                      >
                        {tag}
                        <button
                          type="button"
                          onClick={() => setSelectedTags(prev => prev.filter(t => t !== tag))}
                          className="p-0.5 hover:bg-indigo-100 text-indigo-500 hover:text-indigo-800 rounded-md transition-colors cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {blacklistTags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-gray-150/60">
                    <span className="text-[10px] font-bold text-rose-600 mr-1 flex items-center gap-1">
                      <Ban className="h-3 w-3" /> 避雷屏蔽:
                    </span>
                    {blacklistTags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-0.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-bold border border-rose-100/60"
                      >
                        🚫 {tag}
                        <button
                          type="button"
                          onClick={() => setBlacklistTags(prev => prev.filter(t => t !== tag))}
                          className="p-0.5 hover:bg-rose-100 text-rose-500 hover:text-rose-800 rounded-md transition-colors cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center py-3 bg-gray-50/50 border border-dashed border-gray-250 rounded-xl">
                <span className="text-[11px] text-gray-400 font-medium">💡 点击下方按钮选择包含的喜好题材，或添加避雷黑名单标签（如 BE, 乱伦等）</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setTagModalMode('include');
                  setTagSearchQuery('');
                  setActiveTagTab('全部');
                  setShowTagModal(true);
                }}
                className="flex items-center justify-center gap-1.5 py-2.5 px-4 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 hover:text-indigo-700 rounded-xl text-xs font-bold transition-all border border-indigo-100/55 cursor-pointer shadow-3xs"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>选择喜好题材 ({selectedTags.length > 0 ? `已选 ${selectedTags.length} 个` : '添加'})</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setTagModalMode('exclude');
                  setTagSearchQuery('');
                  setActiveTagTab('全部');
                  setShowTagModal(true);
                }}
                className="flex items-center justify-center gap-1.5 py-2.5 px-4 bg-rose-50 hover:bg-rose-100 text-rose-600 hover:text-rose-700 rounded-xl text-xs font-bold transition-all border border-rose-100/55 cursor-pointer shadow-3xs"
              >
                <Ban className="h-3.5 w-3.5 text-rose-500" />
                <span>设置避雷标签 ({blacklistTags.length > 0 ? `已屏蔽 ${blacklistTags.length} 个` : '如 BE/虐文'})</span>
              </button>
            </div>
          </div>

          {/* Search and sort toolbar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8 bg-white p-4 rounded-2xl border border-gray-100 shadow-2xs">
            <div className="relative flex-1 max-w-md">
              <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
                <Search className="h-4 w-4" />
              </span>
              <input
                type="text"
                placeholder="输入 6 位短码 (如 123456) 直达、搜索标题、作者、正文..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="allow-paste w-full bg-gray-50/50 border border-gray-200 rounded-xl py-2 pl-9 pr-3 text-xs text-gray-850 placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 transition-all"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Multi-Sorting dropdown options */}
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold text-gray-400 font-sans uppercase">排序与过滤:</span>
                <select
                  id="sorting-and-filtering-select"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortOption)}
                  className="rounded-lg border border-gray-200 py-1.5 px-2 text-xs text-gray-650 bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                >
                  <option value="latest">最新发布 📅</option>
                  <option value="non-r18">正常博文（无18） 🍃</option>
                  {!filterR18Active && (
                    <option value="r18">R18 🔞（已关闭过滤）</option>
                  )}
                  {user && (
                    <option value="following">关注作者优先 🌟</option>
                  )}
                  <option value="hottest">最热阅读 🔥</option>
                  <option value="likes">点赞最多 ❤️</option>
                  <option value="collects">最多收藏 📖</option>
                </select>
              </div>

              {!filterR18Active && !isMinorLocked && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !autoBlurR18;
                    setAutoBlurR18(next);
                    showAppToast(
                      next ? '已开启 R18 封面自动模糊保护' : '已关闭 R18 封面自动模糊',
                      'info'
                    );
                  }}
                  title={autoBlurR18 ? '点击关闭 R18 封面自动模糊' : '点击开启 R18 封面自动模糊'}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                    autoBlurR18
                      ? 'bg-rose-50 text-rose-700 border-rose-200/80 hover:bg-rose-100/80'
                      : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  {autoBlurR18 ? <EyeOff className="h-3.5 w-3.5 shrink-0" /> : <Eye className="h-3.5 w-3.5 shrink-0" />}
                  <span>{autoBlurR18 ? 'R18封面模糊：开' : 'R18封面模糊：关'}</span>
                </button>
              )}

              <div className="h-4 w-px bg-gray-200 hidden sm:block"></div>

              <button
                type="button"
                disabled={refreshingPosts}
                onClick={() => setPostsRefreshTick((prev) => prev + 1)}
                title="刷新最新博文列表"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-600 hover:text-indigo-600 hover:border-indigo-200 transition-all cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshingPosts ? 'animate-spin text-indigo-600' : ''}`} />
                <span className="hidden sm:inline">刷新</span>
              </button>

              <div className="flex items-center gap-1.5 bg-gray-100 p-1 rounded-xl shadow-inner">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  title="网格排版"
                  className={`p-1.5 rounded-lg transition-all cursor-pointer ${viewMode === 'grid' ? 'bg-white text-indigo-600 shadow-sm' : 'text-gray-500 hover:text-gray-75'}`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  title="列表排版"
                  className={`p-1.5 rounded-lg transition-all cursor-pointer ${viewMode === 'list' ? 'bg-white text-indigo-600 shadow-sm' : 'text-gray-500 hover:text-gray-75'}`}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Main loading posts state */}
          {loading ? (
            <div className="flex flex-col items-center justify-center py-24">
              <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
              <span className="text-gray-500 text-xs font-semibold mt-4">正在获取精品专栏博文...</span>
            </div>
          ) : filteredPosts.length === 0 ? (
            <div className="text-center py-16 bg-white rounded-2xl border border-gray-100 shadow-sm">
              <div className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gray-50 text-gray-400 mb-4">
                <BookOpen className="h-6 w-6" />
              </div>
              <h3 className="text-sm font-bold text-gray-900 font-display">空空如也</h3>
              <p className="text-xs text-gray-500 mt-2 max-w-sm mx-auto leading-relaxed">
                {search || selectedTags.length > 0 ? '当前筛选条件下暂无公开文章。切换题材或清空搜索词试试。' : '当前专栏还没有发布任何博文噢，快去写篇大作发布吧！'}
              </p>
              {(search || selectedTags.length > 0) && (
                <button
                  onClick={() => {
                    setSearch('');
                    setSelectedTags([]);
                  }}
                  className="mt-4 px-3.5 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                >
                  重置过滤器
                </button>
              )}
            </div>
          ) : (
            <div className={viewMode === 'grid' ? "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5 lg:gap-6" : "space-y-4"}>
              {filteredPosts.map((post, idx) => {
                const hasCover = post.images && post.images.length > 0;
                const coverImage = post.coverImage || (hasCover ? post.images[0] : 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=800&q=80');
                const cleanSummary = post.content.replace(/[#*`_[\]()-]/g, '').slice(0, 80) + '...';

                const isFuture = post.publishAt && new Date(post.publishAt) > new Date();

                return (
                  <motion.div
                    key={post.id}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.22, delay: Math.min(idx, 8) * 0.025, ease: [0.16, 1, 0.3, 1] }}
                    whileHover={{ y: -2 }}
                    onClick={() => onSelectPost(post.id)}
                    className={`group bg-white rounded-2xl overflow-hidden border border-gray-100 cursor-pointer shadow-2xs hover:shadow-sm transition-shadow duration-200 flex ${viewMode === 'grid' ? 'flex-col' : 'flex-col sm:flex-row h-auto sm:min-h-[164px]'}`}
                  >
                    {/* Image Section */}
                    <div className={`relative overflow-hidden shrink-0 ${viewMode === 'grid' ? 'aspect-video w-full' : 'aspect-video w-full sm:w-64 md:w-72 sm:aspect-auto sm:self-stretch'}`}>
                      <ImageWrapper
                        src={coverImage}
                        alt={post.title}
                        width={500}
                        isR18={post.isR18}
                        enableLightbox={false}
                        className="w-full h-full object-cover object-center transition-transform duration-500 group-hover:scale-102"
                        placeholderClassName="w-full h-full"
                      />
                      
                      {/* Status badges */}
                      <div className="absolute top-2 left-2 z-20 flex flex-col gap-1.5 pointer-events-none">
                        {post.status === 'draft' && (
                          <span className="bg-amber-400 text-amber-950 text-[9px] px-2 py-0.5 rounded-full font-bold shadow-sm">
                            草稿
                          </span>
                        )}
                        {isFuture && (
                          <span className="bg-indigo-600 text-white text-[9px] px-2 py-0.5 rounded-full font-bold shadow-sm">
                            定时待发布
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Content Section */}
                    <div className="p-5 flex flex-col justify-between flex-grow text-left">
                      <div className="space-y-1.5">
                        <h3 className="font-display font-bold text-gray-900 group-hover:text-indigo-600 transition-colors line-clamp-1 text-sm sm:text-base leading-snug flex items-center gap-1.5 flex-wrap">
                          {post.isR18 && (
                            <span className="shrink-0 bg-rose-100 text-rose-700 text-[9px] font-extrabold px-1.5 py-0.5 rounded-md uppercase tracking-wider font-mono">
                              R18
                            </span>
                          )}
                          {post.isRecommended && post.recommendedAt && (new Date().getTime() - new Date(post.recommendedAt).getTime() < 48 * 60 * 60 * 1000) && (
                            <span className="shrink-0 bg-amber-50 text-amber-700 border border-amber-200/50 text-[9px] font-extrabold px-1.5 py-0.5 rounded-md flex items-center gap-0.5 shadow-3xs">
                              <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-500 animate-pulse" />
                              站长推荐
                            </span>
                          )}
                          <span>{post.title}</span>
                        </h3>
                        <p className="text-gray-500 text-[11px] sm:text-xs line-clamp-2 md:line-clamp-3 leading-relaxed">
                          {cleanSummary}
                        </p>
                      </div>

                      {/* Render Tags Chips directly on the Feed */}
                      {post.tags && post.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-2">
                          {post.tags.map((tg) => (
                            <span key={tg} className="bg-gray-100 text-gray-600 text-[9px] font-bold px-1.5 py-0.5 rounded">
                              #{tg}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="flex items-center justify-between pt-3.5 border-t border-gray-100 mt-4 text-[10px] text-gray-400">
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            if (onSelectAuthor) onSelectAuthor(post.authorId);
                          }}
                          className="flex items-center gap-1.5 font-semibold text-gray-655 hover:text-indigo-600 transition-all cursor-pointer"
                          title="点击查看作者主页"
                        >
                          {post.authorAvatar ? (
                            <img
                              src={getDisplayImageUrl(post.authorAvatar, { width: 80, height: 80, crop: 'fill', quality: 'auto:good' })}
                              alt={post.authorName}
                              className="h-5 w-5 rounded-full object-cover border border-gray-100 shadow-3xs group-hover:scale-105 transition-all"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <span className="p-0.5 bg-indigo-50 text-indigo-500 rounded-full">
                              <UserIcon className="h-3.5 w-3.5" />
                            </span>
                          )}
                          <span>{post.authorName}</span>
                        </div>

                        <div className="flex items-center gap-2.5 font-mono font-semibold">
                          {post.views !== undefined && (
                            <span className="flex items-center gap-0.5">
                              <Eye className="h-3 w-3" />
                              {post.views}
                            </span>
                          )}
                          <span className="flex items-center gap-0.5 text-rose-500">
                            <Heart className="h-3 w-3 fill-rose-500 text-rose-500" />
                            {post.likes || 0}
                          </span>
                          {post.collects !== undefined && post.collects > 0 && (
                            <span className="flex items-center gap-0.5 text-indigo-500">
                              <Bookmark className="h-3 w-3 fill-indigo-500 text-indigo-500" />
                              {post.collects}
                            </span>
                          )}
                          <span className="flex items-center gap-0.5">
                            <Calendar className="h-3 w-3" />
                            {new Date(post.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}

          {/* Progressive Load More Button to strictly manage network consumption */}
          {posts.length >= feedLimit && (
            <div className="mt-8 flex justify-center pb-4">
              <button
                type="button"
                onClick={() => setFeedLimit(prev => prev + 15)}
                className="px-6 py-2.5 bg-white border border-gray-200 hover:border-indigo-300 hover:bg-indigo-50/40 text-gray-700 hover:text-indigo-600 rounded-xl text-xs font-bold transition-all shadow-2xs flex items-center gap-2 cursor-pointer"
              >
                <span>加载更多博文 (+15)</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </>
      )}

      {homeTab === 'community' && (
        /* -------------------------------------------------------------
           同人互动广场 (COMMUNITY HUB) VIEWS
           ------------------------------------------------------------- */
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 animate-fade-in text-left">
          {/* Main Two-Column Left Area */}
          <div className="lg:col-span-2 space-y-8">
            
            {/* 0. 官方置顶活动 (Official Campaigns & Challenges) */}
            {campaignEvents.length > 0 && (
              <div className="bg-indigo-950 text-white rounded-2xl p-6 shadow-md border border-indigo-900 space-y-4 relative overflow-hidden">
                {/* Decorative background ambient glows */}
                <div className="absolute top-0 right-0 w-48 h-48 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
                <div className="absolute bottom-0 left-12 w-32 h-32 bg-purple-500/10 rounded-full blur-2xl pointer-events-none" />

                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 bg-indigo-500/20 text-indigo-300 rounded-xl">
                      <Trophy className="h-5 w-5 animate-bounce" />
                    </div>
                    <div>
                      <h3 className="text-sm font-black font-display tracking-tight text-indigo-50">站内特别企划 & 官方挑战</h3>
                      <p className="text-[10px] text-indigo-300 font-medium">参加官方企划赢取海量积分与绝版「同人神笔」等虚拟成就荣誉勋章！</p>
                    </div>
                  </div>
                </div>

                <div className="space-y-3 pt-1">
                  {campaignEvents.map((evt) => {
                    const isJoined = user && evt.participants?.includes(user.uid);
                    return (
                      <div
                        key={evt.id}
                        className="bg-indigo-900/40 hover:bg-indigo-900/50 border border-indigo-800/60 rounded-xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 transition-colors"
                      >
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`px-2 py-0.5 rounded text-[8px] font-black uppercase ${
                              evt.type === 'writing_challenge'
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                : evt.type === 'reading_punch'
                                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                                : 'bg-indigo-500/30 text-indigo-200 border border-indigo-500/40'
                            }`}>
                              {evt.type === 'writing_challenge' ? '✍️ 写作极限挑战' : evt.type === 'reading_punch' ? '📖 读者阅读打卡' : '🔥 专属CP征文大赛'}
                            </span>
                            <span className="font-bold text-xs line-clamp-1">{evt.title}</span>
                          </div>

                          <p className="text-[11px] text-indigo-200 font-medium line-clamp-2">
                            {evt.description}
                          </p>

                          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[9px] text-indigo-300/80 font-bold font-sans">
                            <span className="flex items-center gap-1"><Clock className="h-3 w-3" /> 周期: {evt.startDate} 至 {evt.endDate}</span>
                            <span className="flex items-center gap-1 text-emerald-400"><Award className="h-3 w-3 text-emerald-400" /> 奖励: {evt.rewards}</span>
                          </div>
                        </div>

                        <div className="flex sm:flex-col items-end justify-between sm:justify-center gap-2 shrink-0 border-t sm:border-t-0 border-indigo-800/40 pt-2.5 sm:pt-0">
                          <div className="text-right">
                            <span className="text-[10px] font-bold text-indigo-300 block">已报名人数</span>
                            <span className="text-sm font-black font-mono text-white">{evt.participantCount || 0} 人</span>
                          </div>

                          <button
                            onClick={() => handleJoinCampaign(evt.id, evt.participants)}
                            disabled={isJoined}
                            className={`px-3 py-1.5 rounded-lg text-[10px] font-black shadow-xs transition-all flex items-center gap-1 shrink-0 cursor-pointer ${
                              isJoined
                                ? 'bg-emerald-600 hover:bg-emerald-700 text-white border border-emerald-500'
                                : 'bg-white hover:bg-indigo-50 text-indigo-950'
                            }`}
                          >
                            {isJoined ? (
                              <>
                                <Check className="h-3 w-3 stroke-[3]" />
                                <span>已报名参赛</span>
                              </>
                            ) : (
                              <span>立即报名参与</span>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 1. 每日阅读打卡 / 7-Day Streak challenge */}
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
                <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-2xs space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 bg-rose-50 text-rose-600 rounded-xl">
                        <Flame className="h-5 w-5 animate-pulse text-rose-500" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-gray-900 font-display">连续阅读打卡挑战</h3>
                        <p className="text-[10px] text-gray-400">每天阅读任意博文即在此打卡，连续打卡可获得尊贵虚拟成就称号勋章！</p>
                      </div>
                    </div>
                    
                    <button
                      onClick={handleCheckIn}
                      disabled={checkingIn || isTodayCheckedIn}
                      className={`px-5 py-2 rounded-xl text-xs font-black tracking-wide shadow-sm hover:shadow transition-all shrink-0 cursor-pointer ${
                        isTodayCheckedIn
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-not-allowed'
                          : 'bg-gradient-to-r from-rose-500 to-amber-500 text-white hover:opacity-90'
                      }`}
                    >
                      {checkingIn ? (
                        <div className="flex items-center gap-1.5">
                          <Loader2 className="h-3 w-3 border-white shrink-0" />
                          记录中...
                        </div>
                      ) : isTodayCheckedIn ? (
                        '✨ 今日已完成打卡'
                      ) : (
                        '🚀 立即今日打卡'
                      )}
                    </button>
                  </div>

                  {/* 7 Days Progress bubbles */}
                  <div className="grid grid-cols-7 gap-2.5 py-2.5">
                    {[...Array(7)].map((_, i) => {
                      const dayNum = i + 1;
                      const isCompleted = currentStreak >= dayNum;
                      
                      return (
                        <div
                          key={i}
                          className={`flex flex-col items-center justify-center p-2.5 rounded-xl border transition-all ${
                            isCompleted
                              ? 'bg-rose-50/50 border-rose-200 text-rose-600 shadow-3xs'
                              : 'bg-gray-50 border-gray-200/65 text-gray-400'
                          }`}
                        >
                          <span className="text-[9px] font-sans font-bold uppercase">DAY {dayNum}</span>
                          <div className="h-6 w-6 rounded-full flex items-center justify-center mt-1 bg-white border border-gray-150">
                            {isCompleted ? (
                              <Check className="h-3.5 w-3.5 text-rose-500 font-black" />
                            ) : (
                              <Clock className="h-3.5 w-3.5 text-gray-300" />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Badges section */}
                  <div className="bg-gray-50/60 rounded-xl p-4 border border-gray-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div className="space-y-1">
                      <span className="text-[10px] font-bold text-gray-400 uppercase font-sans tracking-wider block">我的打卡数据 & 实绩</span>
                      <div className="flex items-center gap-2">
                        <span className="text-xl font-black text-rose-600 font-mono">{currentStreak}</span>
                        <span className="text-xs text-gray-600 font-medium">天连续打卡里程碑</span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-[10px] font-bold text-gray-400 uppercase font-sans tracking-wider block">已获得荣誉成就勋章</span>
                      <div className="flex flex-wrap gap-1.5">
                        {allBadges.length > 0 ? (
                          allBadges.map(badge => (
                            <span
                              key={badge}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-200 shadow-3xs animate-fade-in"
                            >
                              <Award className="h-3.5 w-3.5 text-rose-600" />
                              {badge}
                            </span>
                          ))
                        ) : (
                          <span className="text-[10px] text-gray-400 italic">暂无勋章，连续打卡1天、3天、7天将获得荣誉！</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* 2. CP 投票 / Pick 榜 (Monthly CP Theme) */}
            <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-2xs space-y-4">
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-indigo-50 text-indigo-600 rounded-xl">
                  <Heart className="h-5 w-5 text-indigo-600 fill-indigo-100" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-gray-900 font-display">月度热门 CP 投票 / Pick 榜</h3>
                  <p className="text-[10px] text-gray-400">本期主题：爱恨纠葛与宿命宿敌，快来为你最意难平的同人CP投上宝贵的一票！</p>
                </div>
              </div>

              {cpPoll ? (
                <div className="space-y-4 pt-1">
                  <div className="p-4 bg-indigo-50/30 rounded-xl border border-indigo-100/50">
                    <h4 className="text-xs font-black text-indigo-950 font-display mb-1">{cpPoll.title}</h4>
                    <p className="text-[11px] text-gray-600 leading-relaxed font-sans">{cpPoll.description}</p>
                  </div>

                  <div className="space-y-3.5">
                    {cpPoll.candidates.map((cand) => {
                      const candVotes = typeof cand.votesCount === 'number' ? cand.votesCount : (cand.votes || 0);
                      const totalVotes = cpPoll.candidates.reduce((sum, c) => {
                        const v = typeof c.votesCount === 'number' ? c.votesCount : (c.votes || 0);
                        return sum + v;
                      }, 0) || 1;
                      const percentage = Math.round((candVotes / totalVotes) * 100);
                      const hasVotedThisPoll = cpPoll.candidates.some(c => c.voters && c.voters.includes(user?.uid || ''));
                      const userVotedThisCand = cand.voters && cand.voters.includes(user?.uid || '');
                      const candName = cand.title || cand.name || 'CP 组合';
                      const candDesc = cand.subTitle || cand.quote || cand.description || '';

                      return (
                        <div key={cand.id} className="bg-gray-50/50 p-4 rounded-xl border border-gray-150/70 space-y-3 relative overflow-hidden group">
                          <div className="flex justify-between items-start gap-4">
                            <div className="space-y-0.5 text-left min-w-0">
                              <h5 className="text-xs font-extrabold text-gray-900 font-display flex items-center gap-1.5">
                                {candName}
                                {userVotedThisCand && (
                                  <span className="text-[8px] bg-indigo-100 text-indigo-850 px-1.5 py-0.5 rounded-md font-bold shrink-0">
                                    ★ 我的选择
                                  </span>
                                )}
                              </h5>
                              {candDesc && <p className="text-[10px] text-gray-500 leading-normal line-clamp-2">{candDesc}</p>}
                            </div>

                            <button
                              onClick={() => handleVoteCP(cand.id)}
                              disabled={votingId !== null || hasVotedThisPoll}
                              className={`px-3 py-1.5 rounded-lg text-[10px] font-black transition-all shrink-0 cursor-pointer ${
                                userVotedThisCand
                                  ? 'bg-indigo-600 text-white shadow-3xs'
                                  : hasVotedThisPoll
                                  ? 'bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed'
                                  : 'bg-white border border-indigo-200 text-indigo-655 hover:bg-indigo-50 shadow-3xs'
                              }`}
                            >
                              {votingId === cand.id ? (
                                <Loader2 className="h-3 w-3 border-indigo-600 shrink-0" />
                              ) : userVotedThisCand ? (
                                '已支持'
                              ) : (
                                '投票支持'
                              )}
                            </button>
                          </div>

                          {/* Progress bar */}
                          <div className="space-y-1 pt-1 shrink-0">
                            <div className="flex justify-between items-center text-[10px] text-gray-400 font-semibold font-mono">
                              <span>支持率 {percentage}%</span>
                              <span>{candVotes} 票</span>
                            </div>
                            <div className="h-2 w-full bg-gray-100 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-indigo-600 rounded-full transition-all duration-1000"
                                style={{ width: `${percentage}%` }}
                              ></div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-gray-400 italic py-6 text-center">暂无进行中的 CP 投票主题...</p>
              )}
            </div>

            {/* 3. 求文悬赏与许愿广场 */}
            <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-2xs space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 bg-amber-50 text-amber-600 rounded-xl">
                    <Gift className="h-5 w-5 text-amber-600" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-gray-900 font-display">求文悬赏 / 读者许愿池</h3>
                    <p className="text-[10px] text-gray-400">找不到满意的题材？发布您的“求文悬赏”，广邀大触作者们揭榜应征执笔！</p>
                  </div>
                </div>

                <button
                  onClick={() => {
                    if (!user) {
                      showAppToast("请先登录。", "warning");
                      return;
                    }
                    setShowBountyModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-600 text-white hover:bg-amber-500 rounded-xl text-xs font-black transition-all cursor-pointer shadow-sm hover:shadow"
                >
                  <Plus className="h-3.5 w-3.5" />
                  发布悬赏求文
                </button>
              </div>

              {/* Bounties List */}
              <div className="space-y-4 pt-2">
                {bounties.length === 0 ? (
                  <div className="text-center py-10 bg-gray-50/50 rounded-2xl border border-dashed border-gray-200">
                    <p className="text-xs text-gray-400 italic">许愿池空空如也，快来发布第一个心仪的同人文章悬赏吧~</p>
                  </div>
                ) : (
                  bounties.map((bounty) => (
                    <div key={bounty.id} className="bg-white p-5 rounded-xl border border-gray-150 shadow-3xs space-y-4 text-left">
                      {/* Bounty Card Header */}
                      <div className="flex justify-between items-start gap-4">
                        <div className="flex gap-2.5 items-center min-w-0 text-left">
                          <div className="h-8 w-8 rounded-full bg-gray-100 overflow-hidden shrink-0">
                            {bounty.avatar ? (
                              <img
                                src={getDisplayImageUrl(bounty.avatar, { width: 96, height: 96, crop: 'fill', quality: 'auto:good' })}
                                alt={bounty.username}
                                className="h-full w-full object-cover"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <div className="h-full w-full flex items-center justify-center bg-amber-50 text-amber-600 text-xs font-bold">
                                {bounty.username.slice(0, 1)}
                              </div>
                            )}
                          </div>
                          <div className="min-w-0">
                            <h4 className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
                              {bounty.username}
                              <span className="text-[9px] text-gray-400 font-mono">
                                {new Date(bounty.createdAt).toLocaleDateString()}
                              </span>
                            </h4>
                            <p className="text-[10px] text-gray-400 font-medium">发起同人许愿</p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-black bg-amber-50 text-amber-800 border border-amber-100">
                            💰 {bounty.rewardAmount} 积分
                          </span>
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-extrabold ${
                            bounty.status === 'open'
                              ? 'bg-indigo-50 text-indigo-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}>
                            {bounty.status === 'open' ? '招募中' : '已结单'}
                          </span>
                          {(bounty.userId === user?.uid || user?.role === 'owner') && (
                            <button
                              onClick={() => handleDeleteBounty(bounty.id)}
                              className="p-1 hover:bg-gray-100 text-gray-400 hover:text-rose-600 rounded-md transition-colors"
                              title="删除悬赏"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Title & Description */}
                      <div className="space-y-1.5 pl-0.5">
                        <h4 className="text-sm font-extrabold text-gray-900 font-display flex items-center gap-1.5">
                          🌟 {bounty.title}
                        </h4>
                        <p className="text-xs text-gray-650 leading-relaxed whitespace-pre-wrap">{bounty.description}</p>
                      </div>

                      {/* Claims (Entries) list */}
                      {bounty.claims && bounty.claims.length > 0 && (
                        <div className="bg-gray-50 p-4 rounded-xl space-y-3 border border-gray-100">
                          <span className="text-[10px] font-black text-gray-400 uppercase font-sans tracking-wide block border-b border-gray-200/50 pb-1.5">
                            📖 揭榜应征作品 ({bounty.claims.length})
                          </span>
                          
                          <div className="space-y-3">
                            {bounty.claims.map((claim) => (
                              <div key={claim.id} className="bg-white p-3 rounded-lg border border-gray-150 text-[11px] leading-relaxed relative group/claim">
                                <div className="flex justify-between items-start gap-4 mb-2">
                                  <div className="flex gap-1.5 items-center font-sans">
                                    <div className="h-5 w-5 rounded-full overflow-hidden shrink-0 bg-gray-100">
                                      {claim.avatar ? (
                                        <img
                                          src={getDisplayImageUrl(claim.avatar, { width: 80, height: 80, crop: 'fill', quality: 'auto:good' })}
                                          alt={claim.username}
                                          className="h-full w-full object-cover"
                                          referrerPolicy="no-referrer"
                                        />
                                      ) : (
                                        <div className="h-full w-full flex items-center justify-center bg-indigo-50 text-indigo-600 text-[8px] font-bold">
                                          {claim.username.slice(0, 1)}
                                        </div>
                                      )}
                                    </div>
                                    <span className="font-bold text-gray-850">{claim.username}</span>
                                    <span className="text-[9px] text-gray-400">
                                      应征于 {new Date(claim.createdAt).toLocaleDateString()}
                                    </span>
                                  </div>

                                  {claim.isAccepted ? (
                                    <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[9px] font-bold">
                                      🏆 已中选
                                    </span>
                                  ) : bounty.status === 'open' && (bounty.userId === user?.uid || user?.role === 'owner') ? (
                                    <button
                                      onClick={() => handleAcceptClaim(bounty.id, claim.id)}
                                      className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded text-[9px] font-bold transition-all cursor-pointer"
                                    >
                                      🏆 选定中选
                                    </button>
                                  ) : null}
                                </div>

                                <div className="space-y-1 text-left font-sans">
                                  <p className="text-gray-850">
                                    <span className="font-bold text-indigo-650">推荐/创作作品：</span>
                                    {claim.storyLink && isSafeHttpUrl(claim.storyLink) ? (
                                      <a
                                        href={claim.storyLink}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={(e) => {
                                          const env = detectPlatformEnvironment();
                                          if (env.isNativeApp || env.isDesktopApp) {
                                            e.preventDefault();
                                            void openExternalUrl(claim.storyLink!);
                                          }
                                        }}
                                        className="text-indigo-600 hover:underline font-bold"
                                      >
                                        《{claim.storyTitle}》🔗
                                      </a>
                                    ) : (
                                      <span className="font-semibold text-gray-900">《{claim.storyTitle}》</span>
                                    )}
                                  </p>
                                  <p className="text-gray-500 italic mt-1">「 {claim.comment} 」</p>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Action to bid / claim */}
                      {bounty.status === 'open' && claimingBountyId !== bounty.id && (
                        <button
                          onClick={() => {
                            if (!user) {
                              showAppToast("请先登录。", "warning");
                              return;
                            }
                            setClaimingBountyId(bounty.id);
                          }}
                          className="w-full py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-650 hover:text-indigo-700 text-xs font-extrabold rounded-xl transition-all border border-indigo-100/50 cursor-pointer"
                        >
                          ✍️ 我来揭榜 (提交推荐/写新文)
                        </button>
                      )}

                      {/* Collapsible Claim Form */}
                      {claimingBountyId === bounty.id && (
                        <form onSubmit={handleSubmitClaim} className="bg-indigo-50/40 p-4 rounded-xl border border-indigo-100/50 space-y-3">
                          <div className="flex justify-between items-center pb-1">
                            <span className="text-xs font-bold text-indigo-950">提交接单/应征信息</span>
                            <button
                              type="button"
                              onClick={() => setClaimingBountyId(null)}
                              className="text-[10px] text-gray-400 hover:text-gray-650"
                            >
                              取消
                            </button>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <label className="text-[10px] font-bold text-indigo-800">推荐/原创作品标题*</label>
                              <input
                                type="text"
                                placeholder="如：《宿命之引》"
                                value={claimTitle}
                                onChange={(e) => setClaimTitle(e.target.value)}
                                className="allow-paste block w-full rounded-lg border border-gray-250 bg-white p-2 text-xs focus:ring-1 focus:ring-indigo-500"
                                required
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[10px] font-bold text-indigo-800">作品链接（选填）</label>
                              <input
                                type="text"
                                placeholder="可填站内或其他博文地址"
                                value={claimLink}
                                onChange={(e) => setClaimLink(e.target.value)}
                                className="allow-paste block w-full rounded-lg border border-gray-250 bg-white p-2 text-xs focus:ring-1 focus:ring-indigo-500"
                              />
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label className="text-[10px] font-bold text-indigo-800">自荐或推荐寄语*</label>
                            <textarea
                              placeholder="说明该作品如何契合悬赏需求，或者简述您的应征大纲与创作特色..."
                              value={claimComment}
                              onChange={(e) => setClaimComment(e.target.value)}
                              className="allow-paste block w-full rounded-lg border border-gray-250 bg-white p-2 text-xs h-16 focus:ring-1 focus:ring-indigo-500"
                              required
                            ></textarea>
                          </div>

                          <button
                            type="submit"
                            disabled={claimSubmitting}
                            className="w-full py-2 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 transition-all shadow-3xs"
                          >
                            {claimSubmitting ? '提交应征中...' : '确认应征并揭榜 ✨'}
                          </button>
                        </form>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* 4. 同人书单推荐 (Shareable Custom Booklists) */}
            <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-2xs space-y-4">
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-indigo-50 text-indigo-600 rounded-xl">
                  <List className="h-5 w-5 text-indigo-600" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-gray-900 font-display">同好推荐书单广场</h3>
                  <p className="text-[10px] text-gray-400">由各位同人爱好者创建的公开精品合集与推荐书单，点击直接跳转畅读！</p>
                </div>
              </div>
              
              <BooklistsSection
                user={user}
                onSelectPost={(postId) => {
                  onSelectPost(postId);
                  onNavigate('post-detail');
                }}
              />
            </div>

          </div>

          {/* Right Sidebar Community Panels */}
          <div className="space-y-8">
            
            {/* 4. 读者粉丝贡献榜 */}
            <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-2xs space-y-4 text-left">
              <div className="flex items-center gap-2">
                <Trophy className="h-5 w-5 text-amber-500" />
                <h3 className="text-sm font-bold text-gray-900 font-display">同人真爱粉丝榜</h3>
              </div>
              <p className="text-[10px] text-gray-400">根据热烈互动（评论次数、回复同好等）自动折算的本站活跃读者粉丝贡献度！</p>

              <div className="space-y-3 pt-2">
                {topFansList.length === 0 ? (
                  <p className="text-xs text-gray-400 italic py-4 text-center">暂无粉丝数据（快发表你的第一条热评吧）</p>
                ) : (
                  topFansList.map((fan, index) => {
                    const rank = index + 1;
                    return (
                      <div key={fan.userId} className="flex items-center justify-between p-2.5 hover:bg-gray-50 rounded-xl transition-all border border-transparent hover:border-gray-100">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {/* Rank Icon or Badge */}
                          <div className={`h-6 w-6 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${
                            rank === 1
                              ? 'bg-amber-100 text-amber-800'
                              : rank === 2
                              ? 'bg-slate-150 text-slate-700'
                              : rank === 3
                              ? 'bg-orange-100 text-orange-800'
                              : 'bg-gray-100 text-gray-500'
                          }`}>
                            {rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : rank}
                          </div>

                          <div className="h-7 w-7 rounded-full bg-gray-150 overflow-hidden shrink-0">
                            {fan.avatar ? (
                              <img
                                src={getDisplayImageUrl(fan.avatar, { width: 96, height: 96, crop: 'fill', quality: 'auto:good' })}
                                alt={fan.username}
                                className="h-full w-full object-cover"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <div className="h-full w-full flex items-center justify-center bg-indigo-50 text-indigo-650 text-[10px] font-bold">
                                {fan.username.slice(0, 1)}
                              </div>
                            )}
                          </div>

                          <span className="text-xs font-bold text-gray-750 truncate max-w-[100px]">
                            {fan.username}
                          </span>
                        </div>

                        <span className="text-[10px] font-extrabold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full shrink-0">
                          🔥 {fan.score} 贡献度
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* 5. 热门飙升趋势榜 */}
            <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-2xs space-y-4 text-left">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-rose-500" />
                <h3 className="text-sm font-bold text-gray-900 font-display">热门飙升同人佳作</h3>
              </div>

              <div className="space-y-4 pt-1">
                {[...posts]
                  .filter((post) => !(filterR18Active && (post.isR18 || r18AuthorIdSet.has(post.authorId))))
                  .sort((a, b) => ((b.views || 0) + (b.likes || 0) * 5) - ((a.views || 0) + (a.likes || 0) * 5))
                  .slice(0, 3)
                  .map((post, idx) => {
                    const rank = idx + 1;
                    return (
                      <div
                        key={post.id}
                        onClick={() => onSelectPost(post.id)}
                        className="flex gap-3 bg-gray-50/30 p-2.5 rounded-xl border border-gray-150/50 hover:border-indigo-150 shadow-3xs hover:shadow-2xs cursor-pointer transition-all duration-300 group"
                      >
                        <div className={`h-7 w-7 rounded-lg flex items-center justify-center text-xs font-black shrink-0 ${
                          rank === 1
                            ? 'bg-rose-100 text-rose-800'
                            : rank === 2
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-gray-100 text-gray-600'
                        }`}>
                          {rank}
                        </div>

                        <div className="min-w-0 flex-grow text-left space-y-0.5">
                          <h4 className="text-xs font-bold text-gray-950 group-hover:text-indigo-650 transition-colors line-clamp-1 font-sans">
                            {post.title}
                          </h4>
                          <p className="text-[10px] text-gray-400">
                            作者: <span className="font-semibold text-gray-500">{post.authorName}</span>
                          </p>
                          <div className="flex items-center gap-2 pt-0.5 text-[9px] text-gray-400 font-medium">
                            <span className="flex items-center gap-0.5">
                              <Eye className="h-2.5 w-2.5" />
                              {post.views || 0}
                            </span>
                            <span className="flex items-center gap-0.5">
                              <Heart className="h-2.5 w-2.5 text-rose-500" />
                              {post.likes || 0}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>

          </div>

          {/* Create Bounty Modal */}
          <AnimatePresence>
          {showBountyModal && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowBountyModal(false)}
              className="fixed inset-0 bg-zinc-950/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 z-50"
            >
              <motion.div
                initial={{ opacity: 0, y: 24, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 16, scale: 0.98 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                onClick={(e) => e.stopPropagation()}
                className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full border border-gray-100 shadow-2xl p-5 sm:p-6 space-y-4 text-left max-h-[90dvh] overflow-y-auto pb-safe"
              >
                <div className="flex justify-between items-start">
                  <div className="flex items-center gap-2">
                    <span className="p-1.5 bg-amber-50 text-amber-600 rounded-xl">
                      <Gift className="h-5 w-5" />
                    </span>
                    <h3 className="text-base font-bold text-gray-900 font-display">发布求文悬赏 / 许愿</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowBountyModal(false)}
                    className="p-1 rounded-full hover:bg-gray-100 text-gray-400 hover:text-gray-650"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <form onSubmit={handleCreateBounty} className="space-y-4">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-gray-700">悬赏求文主题*</label>
                    <input
                      type="text"
                      placeholder="例如：求一篇傲娇x忠犬的甜文 / 宿敌相爱相杀文"
                      value={newBountyTitle}
                      onChange={(e) => setNewBountyTitle(e.target.value)}
                      className="allow-paste block w-full rounded-xl border border-gray-250 p-2.5 text-xs focus:ring-1 focus:ring-indigo-500"
                      required
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-gray-700">详细需求描述*</label>
                    <textarea
                      placeholder="您可以描述具体的背景（如修仙、现代）、感情线发展、特定台词、或者想看的情节设定..."
                      value={newBountyDesc}
                      onChange={(e) => setNewBountyDesc(e.target.value)}
                      className="allow-paste block w-full rounded-xl border border-gray-250 p-2.5 text-xs h-28 focus:ring-1 focus:ring-indigo-500"
                      required
                    ></textarea>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-gray-700">悬赏积分数量 (10 - 500)</label>
                    <input
                      type="number"
                      min="10"
                      max="500"
                      value={newBountyPoints}
                      onChange={(e) => setNewBountyPoints(Number(e.target.value))}
                      className="block w-full rounded-xl border border-gray-250 p-2.5 text-xs focus:ring-1 focus:ring-indigo-500"
                      required
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={bountySubmitting}
                    className="w-full py-3 bg-amber-600 text-white rounded-xl text-xs font-bold hover:bg-amber-700 transition-all shadow-sm"
                  >
                    {bountySubmitting ? '正在发布许愿...' : '发布悬赏 💰'}
                  </button>
                </form>
              </motion.div>
            </motion.div>
          )}
          </AnimatePresence>

        </div>
      )}

      {homeTab === 'authors' && (
        <AuthorDirectory currentUser={user} onSelectAuthor={onSelectAuthor || (() => {})} />
      )}

      {/* Premium Tag Selector & Blacklist Modal */}
      <AnimatePresence>
      {showTagModal && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => setShowTagModal(false)}
          className="fixed inset-0 bg-zinc-950/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 z-50"
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-t-3xl sm:rounded-3xl max-w-2xl w-full border border-gray-100 shadow-2xl flex flex-col h-[88dvh] sm:h-[85dvh] max-h-[680px] overflow-hidden text-left"
          >
            
            {/* Header */}
            <div className="p-6 border-b border-gray-100 flex items-start justify-between shrink-0">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className={`p-1.5 rounded-xl ${tagModalMode === 'include' ? 'bg-indigo-50 text-indigo-600' : 'bg-rose-50 text-rose-600'}`}>
                    {tagModalMode === 'include' ? <Tag className="h-5 w-5" /> : <Ban className="h-5 w-5" />}
                  </span>
                  <h3 className="text-base font-bold text-gray-900 font-display">
                    {tagModalMode === 'include' ? '选择题材标签过滤 (包含)' : '设置避雷黑名单标签 (严格剔除)'}
                  </h3>
                </div>
                
                {/* Mode Switcher Tabs */}
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setTagModalMode('include')}
                    className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                      tagModalMode === 'include'
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    ✨ 喜好题材 ({selectedTags.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTagModalMode('exclude')}
                    className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                      tagModalMode === 'exclude'
                        ? 'bg-rose-600 text-white shadow-2xs'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    🚫 避雷黑名单 ({blacklistTags.length})
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowTagModal(false)}
                className="p-1.5 rounded-full hover:bg-gray-100 text-gray-400 hover:text-gray-650 transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Sub-header Controls: Search & Category tabs */}
            <div className="px-6 py-4 bg-gray-50/50 border-b border-gray-100 space-y-3.5 shrink-0">
              {/* Search Bar */}
              <div className="relative">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                <input
                  type="text"
                  placeholder="搜索标签（例如：BE、师徒、古代、骨科、甜...）"
                  value={tagSearchQuery}
                  onChange={(e) => setTagSearchQuery(e.target.value)}
                  className="block w-full rounded-2xl border border-gray-200 pl-10 pr-4 py-2.5 text-xs text-gray-800 bg-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-100/50 focus:border-indigo-300 transition-all font-medium"
                />
                {tagSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setTagSearchQuery('')}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 p-0.5 rounded-md hover:bg-gray-100 text-gray-400 hover:text-gray-650 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Category tabs */}
              {!tagSearchQuery && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                  {['全部', ...Object.keys(TAG_CATEGORIES)].map((category) => (
                    <button
                      key={category}
                      type="button"
                      onClick={() => setActiveTagTab(category)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all shrink-0 cursor-pointer ${
                        activeTagTab === category
                          ? tagModalMode === 'include' ? 'bg-indigo-600 text-white shadow-3xs' : 'bg-rose-600 text-white shadow-3xs'
                          : 'bg-white border border-gray-200 text-gray-550 hover:bg-gray-100'
                      }`}
                    >
                      {category}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Scrollable Tags Area */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {tagSearchQuery ? (
                // Search Results
                <div className="space-y-3">
                  <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                    搜索结果 ({
                      AVAILABLE_TAGS.filter(tag => tag.includes(tagSearchQuery)).length
                    } 个标签)
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {AVAILABLE_TAGS.filter(tag => tag.includes(tagSearchQuery)).map((tag) => {
                      const isIncluded = selectedTags.includes(tag);
                      const isBlacklisted = blacklistTags.includes(tag);
                      const isActiveInCurrentMode = tagModalMode === 'include' ? isIncluded : isBlacklisted;

                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => {
                            if (tagModalMode === 'include') {
                              setSelectedTags(prev => 
                                prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]
                              );
                              // Remove from blacklist if added to include
                              setBlacklistTags(prev => prev.filter(t => t !== tag));
                            } else {
                              setBlacklistTags(prev => 
                                prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]
                              );
                              // Remove from include if added to blacklist
                              setSelectedTags(prev => prev.filter(t => t !== tag));
                            }
                          }}
                          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all border flex items-center gap-1.5 cursor-pointer ${
                            isActiveInCurrentMode
                              ? tagModalMode === 'include'
                                ? 'bg-indigo-600 border-indigo-700 text-white shadow-xs'
                                : 'bg-rose-600 border-rose-700 text-white shadow-xs'
                              : isIncluded
                                ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                                : isBlacklisted
                                  ? 'bg-rose-50 border-rose-200 text-rose-700 line-through'
                                  : 'bg-white border-gray-200 text-gray-650 hover:bg-gray-50'
                          }`}
                        >
                          {isBlacklisted && <Ban className="h-3 w-3 text-rose-400" />}
                          <span>{tag}</span>
                          {isActiveInCurrentMode && <Check className="h-3.5 w-3.5 opacity-90" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                // Categorized list, filtered by active tab
                Object.entries(TAG_CATEGORIES)
                  .filter(([categoryName]) => activeTagTab === '全部' || activeTagTab === categoryName)
                  .map(([categoryName, tags]) => (
                    <div key={categoryName} className="space-y-2.5">
                      <span className="inline-flex items-center text-[10px] font-bold text-gray-500 font-sans tracking-wide bg-gray-100 px-2 py-0.5 rounded">
                        {categoryName}
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {tags.map((tag) => {
                          const isIncluded = selectedTags.includes(tag);
                          const isBlacklisted = blacklistTags.includes(tag);
                          const isActiveInCurrentMode = tagModalMode === 'include' ? isIncluded : isBlacklisted;

                          return (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => {
                                if (tagModalMode === 'include') {
                                  setSelectedTags(prev => 
                                    prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]
                                  );
                                  setBlacklistTags(prev => prev.filter(t => t !== tag));
                                } else {
                                  setBlacklistTags(prev => 
                                    prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]
                                  );
                                  setSelectedTags(prev => prev.filter(t => t !== tag));
                                }
                              }}
                              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all border flex items-center gap-1.5 cursor-pointer ${
                                isActiveInCurrentMode
                                  ? tagModalMode === 'include'
                                    ? 'bg-indigo-600 border-indigo-700 text-white shadow-xs'
                                    : 'bg-rose-600 border-rose-700 text-white shadow-xs'
                                  : isIncluded
                                    ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                                    : isBlacklisted
                                      ? 'bg-rose-50 border-rose-200 text-rose-700 line-through'
                                      : 'bg-white border-gray-200 text-gray-650 hover:bg-gray-50'
                              }`}
                            >
                              {isBlacklisted && <Ban className="h-3 w-3 text-rose-400" />}
                              <span>{tag}</span>
                              {isActiveInCurrentMode && <Check className="h-3.5 w-3.5 opacity-90" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))
              )}
            </div>

            {/* Footer */}
            <div className="p-6 border-t border-gray-100 bg-gray-50/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 shrink-0">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-gray-600">
                  <span>喜好包含: <strong className="text-indigo-600 font-bold">{selectedTags.length}</strong> 个</span>
                  <span className="text-gray-300">|</span>
                  <span>避雷屏蔽: <strong className="text-rose-600 font-bold">{blacklistTags.length}</strong> 个</span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (tagModalMode === 'include') {
                      setSelectedTags([]);
                    } else {
                      setBlacklistTags([]);
                    }
                  }}
                  className="px-4 py-2 border border-gray-250 hover:bg-gray-100 text-gray-650 hover:text-gray-800 rounded-xl text-xs font-semibold transition-all cursor-pointer"
                >
                  清空当前模式
                </button>
                <button
                  type="button"
                  onClick={() => setShowTagModal(false)}
                  className={`px-5 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer text-white shadow-sm ${
                    tagModalMode === 'include' ? 'bg-indigo-600 hover:bg-indigo-700' : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  确认并应用
                </button>
              </div>
            </div>

          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      <ConfirmModal
        open={Boolean(pendingDeleteBountyId)}
        title="删除求文悬赏"
        description="确定要删除此求文悬赏吗？删除后将无法恢复，已投稿记录也会一并移除。"
        confirmText={deletingBounty ? '正在删除...' : '确认删除'}
        variant="danger"
        loading={deletingBounty}
        onConfirm={confirmDeleteBounty}
        onCancel={() => setPendingDeleteBountyId(null)}
      />

    </div>
  );
}

// Simple loader to replace missing imports
function Loader2({ className }: { className?: string }) {
  return <div className={`animate-spin rounded-full border-2 border-indigo-600 border-t-transparent ${className}`} />;
}
