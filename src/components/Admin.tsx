import React, { useState, useEffect } from 'react';
import * as supabaseDb from '../lib/supabaseDb';
import { AppUser, Post, AuthorApplication, Report, Announcement } from '../types';
import { Users, BookOpen, ShieldAlert, KeyRound, Trash2, Calendar, Shield, ArrowLeft, Loader2, Edit3, Check, X, FileText, AlertTriangle, MessageSquare, Megaphone, Star, Volume2, VolumeX, Search, RefreshCw, CloudUpload, Clock, Flag, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import ImageWrapper from './ImageWrapper';
import AdminEventsTab from './AdminEventsTab';
// [TEMP MIGRATION ENTRY - SAFE TO REMOVE AFTER MIGRATION]
import Base64MigrationPanel from './Base64MigrationPanel';
import { Sparkles } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { showAppToast } from '../utils/toast';
import { DEFAULT_AVATAR_FALLBACK_URL, getDisplayImageUrl } from '../utils/cloudinary';
import { isBootstrapOwnerEmail } from '../lib/supabase';
import { getAuthorTagMeta } from '../utils/ageCompliance';
import {
  extractBanStatusFromRecord,
  formatBanDurationRemaining,
  formatBannedUntilDateTime,
} from '../lib/authService';
import { useOverlayBackHandler } from '../utils/backNavigation';
import {
  getCachedPostById,
  invalidateAnnouncementsCache,
  invalidatePostCache,
  removeCachedPost,
  upsertCachedPost,
} from '../utils/dataCache';

const BAN_REASON_PRESETS = [
  '发布违规/低质内容',
  '恶意刷屏/广告骚扰',
  '冒充他人/账号异常',
  '违反社区规范',
];

type BanDurationOption = '1d' | '3d' | '7d' | '30d' | 'permanent' | 'custom';

interface AdminProps {
  user: AppUser | null;
  onNavigate: (route: string) => void;
  onSelectPost: (postId: string) => void;
  onSelectAuthor?: (userId: string) => void;
  onStartChat?: (userId: string) => void;
  onBack?: () => void;
}

export default function Admin({ user, onNavigate, onSelectPost, onSelectAuthor, onStartChat, onBack }: AdminProps) {
  const [usersList, setUsersList] = useState<AppUser[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userPage, setUserPage] = useState(1);
  const usersPerPage = 10;

  const [postSearch, setPostSearch] = useState('');
  const [appSearch, setAppSearch] = useState('');
  const [reportSearch, setReportSearch] = useState('');

  const [postsList, setPostsList] = useState<Post[]>([]);

  const filteredUsersList = usersList.filter((target) => {
    if (!userSearch.trim()) return true;
    const query = userSearch.toLowerCase();
    return (
      (target.username || '').toLowerCase().includes(query) ||
      (target.email || '').toLowerCase().includes(query) ||
      (target.uid || '').toLowerCase().includes(query)
    );
  });

  const totalUserPages = Math.ceil(filteredUsersList.length / usersPerPage) || 1;
  const paginatedUsersList = filteredUsersList.slice((userPage - 1) * usersPerPage, userPage * usersPerPage);

  const filteredPostsList = postsList.filter((post) => {
    if (!postSearch.trim()) return true;
    const query = postSearch.toLowerCase();
    return (
      (post.title || '').toLowerCase().includes(query) ||
      (post.authorName || '').toLowerCase().includes(query) ||
      (post.id || '').toLowerCase().includes(query)
    );
  });

  const [loadingUsers, setLoadingUsers] = useState(false);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [loadingApps, setLoadingApps] = useState(false);
  const [loadingReports, setLoadingReports] = useState(false);
  // [TEMP MIGRATION ENTRY - SAFE TO REMOVE AFTER MIGRATION] (remove 'migration' from union)
  const [activeTab, setActiveTab] = useState<'users' | 'posts' | 'applications' | 'reports' | 'announcements' | 'events' | 'migration'>('users');
  const [loadedTabs, setLoadedTabs] = useState<Record<string, boolean>>({});
  const [applicationsList, setApplicationsList] = useState<AuthorApplication[]>([]);

  const filteredApplicationsList = applicationsList.filter((app) => {
    if (!appSearch.trim()) return true;
    const query = appSearch.toLowerCase();
    return (
      (app.username || '').toLowerCase().includes(query) ||
      (app.email || '').toLowerCase().includes(query) ||
      (app.bio || '').toLowerCase().includes(query) ||
      (app.sampleContent || '').toLowerCase().includes(query)
    );
  });

  const [reportsList, setReportsList] = useState<Report[]>([]);
  const [reportFilter, setReportFilter] = useState<'all' | 'pending' | 'secondary' | 'handled'>('all');

  const filteredReportsList = reportsList.filter((report) => {
    if (reportFilter === 'pending' && report.status !== 'pending') return false;
    if (reportFilter === 'secondary' && report.reportCategory !== 'secondary_ban_evasion' && !report.autoHandled) {
      return false;
    }
    if (reportFilter === 'handled' && report.status === 'pending') return false;

    if (!reportSearch.trim()) return true;
    const query = reportSearch.toLowerCase();
    return (
      (report.postTitle || '').toLowerCase().includes(query) ||
      (report.targetUsername || '').toLowerCase().includes(query) ||
      (report.targetUserId || '').toLowerCase().includes(query) ||
      (report.matchedBannedUsername || '').toLowerCase().includes(query) ||
      (report.reason || '').toLowerCase().includes(query) ||
      (report.details || '').toLowerCase().includes(query) ||
      (report.reporterName || '').toLowerCase().includes(query)
    );
  });
  
  // Announcements management state
  const [announcementsList, setAnnouncementsList] = useState<Announcement[]>([]);
  const [loadingAnnouncements, setLoadingAnnouncements] = useState(false);
  const [showAnnouncementForm, setShowAnnouncementForm] = useState(false);
  const [editingAnnouncement, setEditingAnnouncement] = useState<Announcement | null>(null);
  const [announcementTitle, setAnnouncementTitle] = useState('');
  const [announcementContent, setAnnouncementContent] = useState('');
  const [announcementActive, setAnnouncementActive] = useState(true);
  const [announcementSearch, setAnnouncementSearch] = useState('');
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [dialogLoading, setDialogLoading] = useState(false);
  const [adminDialog, setAdminDialog] = useState<{
    show: boolean;
    type: 'confirm_role' | 'confirm_delete' | 'info' | 'success' | 'error';
    title: string;
    message: string;
    onConfirm?: () => Promise<void> | void;
  }>({ show: false, type: 'info', title: '', message: '' });
  const [rejectModalApp, setRejectModalApp] = useState<AuthorApplication | null>(null);
  const [rejectReasonInput, setRejectReasonInput] = useState('');
  const [rejectReasonError, setRejectReasonError] = useState<string | null>(null);

  // Fine-grained ban configuration modal state
  const [banModalUser, setBanModalUser] = useState<AppUser | null>(null);
  const [banModalReport, setBanModalReport] = useState<Report | null>(null);
  const [banSelectedPreset, setBanSelectedPreset] = useState<string>(BAN_REASON_PRESETS[0]);
  const [banCustomReason, setBanCustomReason] = useState('');
  const [banDurationType, setBanDurationType] = useState<BanDurationOption>('7d');
  const [banCustomDays, setBanCustomDays] = useState('14');
  const [banFormError, setBanFormError] = useState<string | null>(null);
  const [banSubmitting, setBanSubmitting] = useState(false);

  // Evidence screenshot lightbox preview
  const [evidencePreview, setEvidencePreview] = useState<{
    urls: string[];
    index: number;
    title?: string;
  } | null>(null);

  const handleBackNavigation = () => {
    if (onBack) {
      onBack();
    } else {
      onNavigate('home');
    }
  };

  useOverlayBackHandler(
    Boolean(evidencePreview),
    () => {
      setEvidencePreview(null);
    },
    { closeOnEscape: true }
  );
  useOverlayBackHandler(
    Boolean(banModalUser),
    () => {
      if (!banSubmitting) {
        setBanModalUser(null);
        setBanModalReport(null);
        setBanFormError(null);
      }
    },
    { closeOnEscape: true }
  );
  useOverlayBackHandler(
    Boolean(rejectModalApp),
    () => {
      setRejectModalApp(null);
      setRejectReasonError(null);
    },
    { closeOnEscape: true }
  );
  useOverlayBackHandler(
    adminDialog.show,
    () => {
      if (!dialogLoading) {
        setAdminDialog((prev) => ({ ...prev, show: false }));
      }
    },
    { closeOnEscape: true }
  );
  useOverlayBackHandler(
    showAnnouncementForm,
    () => {
      setShowAnnouncementForm(false);
    },
    { closeOnEscape: true }
  );

  // Verify access: Owner role only
  const isOwner = user && (user.role === 'owner' || user.email === 'zhoyilee@gmail.com');

  // Tab-on-demand fetching instead of 5 simultaneous real-time listeners
  useEffect(() => {
    if (!isOwner) return;
    if (activeTab === 'events' || activeTab === 'migration') return;
    if (loadedTabs[activeTab]) return;

    let cancelled = false;

    const loadActiveTabData = async () => {
      try {
        if (activeTab === 'users') {
          setLoadingUsers(true);
          const loadedUsers = await supabaseDb.getAllUsers(500);
          if (cancelled) return;
          loadedUsers.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
          setUsersList(loadedUsers);
        } else if (activeTab === 'posts') {
          setLoadingPosts(true);
          const loadedPosts = await supabaseDb.getAllPostsForAdmin(500);
          if (cancelled) return;
          loadedPosts.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
          setPostsList(loadedPosts);
        } else if (activeTab === 'applications') {
          setLoadingApps(true);
          const loadedApps = await supabaseDb.getAllAuthorApplications(100);
          if (cancelled) return;
          loadedApps.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
          setApplicationsList(loadedApps);
        } else if (activeTab === 'reports') {
          setLoadingReports(true);
          const loadedReports = await supabaseDb.getAllReports(200);
          if (cancelled) return;
          loadedReports.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
          setReportsList(loadedReports);
        } else if (activeTab === 'announcements') {
          setLoadingAnnouncements(true);
          const loaded = await supabaseDb.getAllAnnouncements(50);
          if (cancelled) return;
          loaded.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
          setAnnouncementsList(loaded);
        }

        if (!cancelled) {
          setLoadedTabs((prev) => ({ ...prev, [activeTab]: true }));
        }
      } catch (error) {
        console.warn(`Failed to load ${activeTab} in admin panel:`, error);
      } finally {
        if (!cancelled) {
          setLoadingUsers(false);
          setLoadingPosts(false);
          setLoadingApps(false);
          setLoadingReports(false);
          setLoadingAnnouncements(false);
        }
      }
    };

    loadActiveTabData();
    return () => {
      cancelled = true;
    };
  }, [isOwner, activeTab, loadedTabs, refreshTrigger]);

  const handleRoleToggle = async (targetUser: AppUser) => {
    if (targetUser.email === 'zhoyilee@gmail.com') {
      setAdminDialog({
        show: true,
        type: 'info',
        title: "无法修改权限",
        message: "站长主管理员 (Bootstrap Owner) 的权限属于终生默认拥有，不提供降级或修改。"
      });
      return;
    }

    const nextRole = targetUser.role === 'reader' ? 'author' : 'reader';
    
    setAdminDialog({
      show: true,
      type: 'confirm_role',
      title: "改变用户权限",
      message: `确定要将用户「${targetUser.username}」的权限从 ${targetUser.role} 修改为 ${nextRole} 吗？\n这将实时同步他的前台访问和发文撰写权力。`,
      onConfirm: async () => {
        setDialogLoading(true);
        try {
          await supabaseDb.updateUser(targetUser.uid, { role: nextRole });
          setUsersList((prev) =>
            prev.map((u) => (u.uid === targetUser.uid ? { ...u, role: nextRole } : u))
          );
          setAdminDialog({
            show: true,
            type: 'success',
            title: "修改成功",
            message: `用户「${targetUser.username}」已成功配置为 ${nextRole} 级别角色。`
          });
        } catch (err: any) {
          console.error("Failed to modify role:", err);
          setAdminDialog({
            show: true,
            type: 'error',
            title: "修改失败",
            message: "操作过程中报错：" + (err.message || String(err))
          });
        } finally {
          setDialogLoading(false);
        }
      }
    });
  };

  const handleFreezeToggle = async (targetUser: AppUser) => {
    if (targetUser.role === 'owner' || isBootstrapOwnerEmail(targetUser.email)) {
      setAdminDialog({
        show: true,
        type: 'info',
        title: "无法封禁本站站长",
        message: "站长及核心管理员账号拥有系统安全特权，不支持执行封禁操作。"
      });
      return;
    }

    const currentBan = extractBanStatusFromRecord(targetUser);
    if (currentBan.isBanned) {
      const remainingLabel = formatBanDurationRemaining(currentBan.bannedUntil);
      setAdminDialog({
        show: true,
        type: 'confirm_role',
        title: "✅ 确认提前解除封禁",
        message: `用户「${targetUser.username}」当前处于封禁状态（${remainingLabel}，原因：${currentBan.reason || '违反社区规范'}）。\n确定要立即提前解除其封禁并恢复正常访问权限吗？`,
        onConfirm: async () => {
          setDialogLoading(true);
          try {
            await supabaseDb.updateUser(targetUser.uid, {
              status: 'active',
              isBanned: false,
              banReason: '',
              bannedUntil: null,
            });
            setUsersList((prev) =>
              prev.map((u) =>
                u.uid === targetUser.uid
                  ? {
                      ...u,
                      status: 'active',
                      isBanned: false,
                      banReason: undefined,
                      bannedUntil: null,
                    }
                  : u
              )
            );
            setAdminDialog({
              show: true,
              type: 'success',
              title: "已提前解除封禁",
              message: `用户「${targetUser.username}」的封禁状态已清除，现可正常登录使用。`
            });
          } catch (err: any) {
            console.error("Failed to unban user:", err);
            setAdminDialog({
              show: true,
              type: 'error',
              title: "解封操作失败",
              message: "操作过程中报错: " + (err.message || String(err))
            });
          } finally {
            setDialogLoading(false);
          }
        }
      });
      return;
    }

    setBanModalReport(null);
    setBanModalUser(targetUser);
    setBanSelectedPreset(BAN_REASON_PRESETS[0]);
    setBanCustomReason('');
    setBanDurationType('7d');
    setBanCustomDays('14');
    setBanFormError(null);
  };

  const computedPreviewBannedUntil = React.useMemo<string | null>(() => {
    if (banDurationType === 'permanent') return null;
    let days = 0;
    if (banDurationType === '1d') days = 1;
    else if (banDurationType === '3d') days = 3;
    else if (banDurationType === '7d') days = 7;
    else if (banDurationType === '30d') days = 30;
    else {
      const parsed = Number(banCustomDays);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3650) {
        return null;
      }
      days = parsed;
    }
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  }, [banDurationType, banCustomDays]);

  const handleConfirmBanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!banModalUser || banSubmitting) return;

    const cleanPreset = banSelectedPreset.trim();
    const cleanCustom = banCustomReason.trim();
    const finalReason =
      cleanPreset && cleanCustom
        ? `${cleanPreset}：${cleanCustom}`
        : cleanPreset || cleanCustom;

    if (!finalReason) {
      setBanFormError('请选择预设违规理由或输入具体封禁说明');
      return;
    }

    let bannedUntilIso: string | null = null;
    if (banDurationType !== 'permanent') {
      let days = 0;
      if (banDurationType === '1d') days = 1;
      else if (banDurationType === '3d') days = 3;
      else if (banDurationType === '7d') days = 7;
      else if (banDurationType === '30d') days = 30;
      else {
        const parsed = Number(banCustomDays);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3650) {
          setBanFormError('自定义封禁天数需为 1 至 3650 之间的整数');
          return;
        }
        days = parsed;
      }
      bannedUntilIso = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    }

    setBanFormError(null);
    setBanSubmitting(true);
    try {
      await supabaseDb.updateUser(banModalUser.uid, {
        status: 'frozen',
        isBanned: true,
        banReason: finalReason,
        bannedUntil: bannedUntilIso,
      });

      const targetUid = banModalUser.uid;
      const targetName = banModalUser.username;
      setUsersList((prev) =>
        prev.map((u) =>
          u.uid === targetUid
            ? {
                ...u,
                status: 'frozen',
                isBanned: true,
                wasBanned: true,
                banReason: finalReason,
                bannedUntil: bannedUntilIso,
              }
            : u
        )
      );

      if (banModalReport) {
        const linkedReportId = banModalReport.id;
        const resolvedNote = `管理员核查后已封禁（${finalReason}）`;
        try {
          await supabaseDb.updateReportStatus(linkedReportId, 'resolved', resolvedNote);
          const handledAt = new Date().toISOString();
          setReportsList((prev) =>
            prev.map((r) =>
              r.id === linkedReportId
                ? { ...r, status: 'resolved', adminNote: resolvedNote, handledAt }
                : r
            )
          );
        } catch (reportErr) {
          console.warn('Failed to mark linked report as resolved:', reportErr);
        }
      }

      setBanModalUser(null);
      setBanModalReport(null);
      showAppToast(
        bannedUntilIso
          ? `已对「${targetName}」实施限时封禁（至 ${formatBannedUntilDateTime(bannedUntilIso)}）`
          : `已对「${targetName}」实施永久封禁`,
        'success'
      );
    } catch (err: any) {
      console.error('Failed to ban user:', err);
      setBanFormError(err?.message || '执行封禁失败，请重试');
    } finally {
      setBanSubmitting(false);
    }
  };

  const handleMuteToggle = async (targetUser: AppUser) => {
    if (targetUser.email === 'zhoyilee@gmail.com') {
      setAdminDialog({
        show: true,
        type: 'info',
        title: "无法禁言本站站长",
        message: "站长主管理员账号拥有安全特权，不支持执行账户禁言。"
      });
      return;
    }

    const nextMute = !targetUser.isMuted;

    setAdminDialog({
      show: true,
      type: 'confirm_role',
      title: nextMute ? "⚠️ 确认实施禁言限制" : "✅ 确认解除禁言状态",
      message: `您正在请求将用户「${targetUser.username}」的发言状态变变更为 [${nextMute ? '禁言限制' : '正常发言'}]。\n禁言后，该用户将无法发布新作品、发表评论、发表短评或给其他用户发送私人来信，但仍可正常浏览和阅读文章。`,
      onConfirm: async () => {
        setDialogLoading(true);
        try {
          await supabaseDb.updateUser(targetUser.uid, { isMuted: nextMute });
          setUsersList((prev) =>
            prev.map((u) => (u.uid === targetUser.uid ? { ...u, isMuted: nextMute } : u))
          );
          setAdminDialog({
            show: true,
            type: 'success',
            title: "禁言状态更新成功",
            message: `用户「${targetUser.username}」已成功配置为 [${nextMute ? '禁言中' : '可发言'}] 状态。`
          });
        } catch (err: any) {
          console.error("Failed to toggle mute status:", err);
          setAdminDialog({
            show: true,
            type: 'error',
            title: "禁言变更失败",
            message: "操作过程中报错: " + (err.message || String(err))
          });
        } finally {
          setDialogLoading(false);
        }
      }
    });
  };

  const handlePostDelete = async (post: Post) => {
    setAdminDialog({
      show: true,
      type: 'confirm_delete',
      title: "确认删除博文",
      message: `确定要永久删除博文「${post.title}」（作者: ${post.authorName}）吗？删除后在数据库里将永久不可恢复。`,
      onConfirm: async () => {
        setDialogLoading(true);
        try {
          await supabaseDb.deletePost(post.id);
          setPostsList((prev) => prev.filter((p) => p.id !== post.id));
          removeCachedPost(post.id);
          invalidatePostCache(post.id);
          setAdminDialog({
            show: true,
            type: 'success',
            title: "文章已删除",
            message: "该文章已经在数据库及前端列表中彻底清空。"
          });
        } catch (err: any) {
          console.error("Failed to delete post from panel:", err);
          setAdminDialog({
            show: true,
            type: 'error',
            title: "删除失败",
            message: "操作过程中报错：" + (err.message || String(err))
          });
        } finally {
          setDialogLoading(false);
        }
      }
    });
  };

  const handleToggleRecommend = async (post: Post) => {
    const isCurrentlyRec = post.isRecommended && post.recommendedAt && (new Date().getTime() - new Date(post.recommendedAt).getTime() < 48 * 60 * 60 * 1000);
    
    try {
      if (isCurrentlyRec) {
        await supabaseDb.updatePost(post.id, {
          isRecommended: false,
          recommendedAt: null as any
        });
        const updatedPost: Post = { ...post, isRecommended: false, recommendedAt: undefined };
        setPostsList((prev) => prev.map((p) => (p.id === post.id ? updatedPost : p)));
        upsertCachedPost(updatedPost);
        invalidatePostCache(post.id);
        setAdminDialog({
          show: true,
          type: 'success',
          title: "取消推荐成功",
          message: `已取消博文「${post.title}」的站长强推。`
        });
      } else {
        const now = new Date().toISOString();
        await supabaseDb.updatePost(post.id, {
          isRecommended: true,
          recommendedAt: now
        });
        const updatedPost: Post = { ...post, isRecommended: true, recommendedAt: now };
        setPostsList((prev) => prev.map((p) => (p.id === post.id ? updatedPost : p)));
        upsertCachedPost(updatedPost);
        invalidatePostCache(post.id);
        setAdminDialog({
          show: true,
          type: 'success',
          title: "站长推荐成功",
          message: `已将博文「${post.title}」加入站长强推名录，将在首页顶部推荐栏持续展示 48 小时！`
        });
      }
    } catch (err: any) {
      console.error("Failed to toggle recommend:", err);
      setAdminDialog({
        show: true,
        type: 'error',
        title: "操作失败",
        message: err.message || String(err)
      });
    }
  };

  // Create or Update announcement
  const handleSaveAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!announcementTitle.trim() || !announcementContent.trim()) {
      showAppToast('请填写完整的标题和内容', 'warning');
      return;
    }

    setDialogLoading(true);
    try {
      if (editingAnnouncement) {
        const nextTitle = announcementTitle.trim();
        const nextContent = announcementContent.trim();
        await supabaseDb.updateAnnouncement(editingAnnouncement.id, {
          title: nextTitle,
          content: nextContent,
          active: announcementActive,
        });
        setAnnouncementsList((prev) =>
          prev.map((a) =>
            a.id === editingAnnouncement.id
              ? { ...a, title: nextTitle, content: nextContent, active: announcementActive }
              : a
          )
        );
      } else {
        const payload = {
          title: announcementTitle.trim(),
          content: announcementContent.trim(),
          active: announcementActive,
          createdAt: new Date().toISOString()
        };
        const created = await supabaseDb.createAnnouncement(payload);
        setAnnouncementsList((prev) => [created, ...prev]);
      }
      invalidateAnnouncementsCache();

      setAnnouncementTitle('');
      setAnnouncementContent('');
      setAnnouncementActive(true);
      setEditingAnnouncement(null);
      setShowAnnouncementForm(false);

      setAdminDialog({
        show: true,
        type: 'success',
        title: "保存公告成功",
        message: "系统公告已成功保存并实时同步生效。"
      });
    } catch (err: any) {
      console.error("Failed to save announcement:", err);
      setAdminDialog({
        show: true,
        type: 'error',
        title: "保存公告失败",
        message: err.message || String(err)
      });
    } finally {
      setDialogLoading(false);
    }
  };

  const handleEditAnnouncementClick = (ann: Announcement) => {
    setEditingAnnouncement(ann);
    setAnnouncementTitle(ann.title);
    setAnnouncementContent(ann.content);
    setAnnouncementActive(ann.active);
    setShowAnnouncementForm(true);
  };

  const handleDeleteAnnouncement = async (annId: string) => {
    setAdminDialog({
      show: true,
      type: 'confirm_delete',
      title: "确认删除公告",
      message: "您确定要删除此公告吗？此操作不可撤销，且将对所有用户实时同步生效。",
      onConfirm: async () => {
        setDialogLoading(true);
        try {
          await supabaseDb.deleteAnnouncement(annId);
          setAnnouncementsList((prev) => prev.filter((a) => a.id !== annId));
          invalidateAnnouncementsCache();
          setAdminDialog({
            show: true,
            type: 'success',
            title: "公告删除成功",
            message: "该公告已从系统中彻底移除。"
          });
        } catch (err: any) {
          console.error("Failed to delete announcement:", err);
          setAdminDialog({
            show: true,
            type: 'error',
            title: "删除公告失败",
            message: err.message || String(err)
          });
        } finally {
          setDialogLoading(false);
        }
      }
    });
  };

  const handleToggleAnnouncementActive = async (ann: Announcement) => {
    try {
      await supabaseDb.updateAnnouncement(ann.id, { active: !ann.active });
      setAnnouncementsList((prev) =>
        prev.map((a) => (a.id === ann.id ? { ...a, active: !ann.active } : a))
      );
      invalidateAnnouncementsCache();
    } catch (err: any) {
      console.error("Failed to toggle announcement status:", err);
    }
  };

  const handleApproveApplication = async (app: AuthorApplication) => {
    setAdminDialog({
      show: true,
      type: 'confirm_role',
      title: "批准作者入驻申请",
      message: `确定要批准用户「${app.username}」的专栏作者入驻申请吗？\n批准后其角色将变更为作者，拥有撰写与定时发布等全套创作者权限，且系统会通知他该喜讯。`,
      onConfirm: async () => {
        setDialogLoading(true);
        try {
          // 1. Update application status to approved
          await supabaseDb.updateAuthorApplication(app.id, { status: 'approved' });

          // 2. Update user role to 'author'
          await supabaseDb.updateUser(app.userId, { role: 'author' });

          setApplicationsList((prev) =>
            prev.map((item) => (item.id === app.id ? { ...item, status: 'approved' } : item))
          );
          setUsersList((prev) =>
            prev.map((u) => (u.uid === app.userId ? { ...u, role: 'author' } : u))
          );

          // 3. Create system notification for applicant
          await supabaseDb.createNotification({
            recipientId: app.userId,
            senderId: user?.uid || 'system',
            senderName: user?.username || '站长',
            senderAvatar: user?.avatar || '',
            type: 'system',
            title: '您的作者申请已通过！🎉',
            body: '恭喜！您的作者资质申请已被站长批准。现在您可以撰写和发表博文，开启您的同人创作专栏了！',
            read: false,
            createdAt: new Date().toISOString()
          });

          setAdminDialog({
            show: true,
            type: 'success',
            title: "入驻申请批准成功",
            message: `已成功将「${app.username}」升级为作者，并发送系统贺信。`
          });
        } catch (err: any) {
          console.error("Failed to approve application:", err);
          setAdminDialog({
            show: true,
            type: 'error',
            title: "批准操作失败",
            message: "操作失败：" + (err.message || String(err))
          });
        } finally {
          setDialogLoading(false);
        }
      }
    });
  };

  const handleRejectApplication = (app: AuthorApplication) => {
    setRejectModalApp(app);
    setRejectReasonInput('');
    setRejectReasonError(null);
  };

  const handleConfirmRejectReason = () => {
    if (!rejectModalApp) return;
    const rejectReason = rejectReasonInput.trim();
    if (!rejectReason) {
      setRejectReasonError('必须输入拒绝理由，否则无法拒绝。');
      return;
    }

    const targetApp = rejectModalApp;
    setRejectModalApp(null);
    setRejectReasonInput('');
    setRejectReasonError(null);

    setAdminDialog({
      show: true,
      type: 'confirm_role',
      title: "拒绝作者入驻申请",
      message: `确定要拒绝用户「${targetApp.username}」的入驻申请吗？\n拒绝理由：${rejectReason}`,
      onConfirm: async () => {
        setDialogLoading(true);
        try {
          // 1. Update application status to rejected and set rejectReason
          await supabaseDb.updateAuthorApplication(targetApp.id, {
            status: 'rejected',
            rejectReason: rejectReason
          });
          setApplicationsList((prev) =>
            prev.map((item) =>
              item.id === targetApp.id ? { ...item, status: 'rejected', rejectReason } : item
            )
          );

          // 2. Create system notification for applicant
          await supabaseDb.createNotification({
            recipientId: targetApp.userId,
            senderId: user?.uid || 'system',
            senderName: user?.username || '站长',
            senderAvatar: user?.avatar || '',
            type: 'system',
            title: '您的作者申请未通过 📨',
            body: `抱歉，您的作者资质入驻申请已被站长拒绝。拒绝原因：${rejectReason}`,
            read: false,
            createdAt: new Date().toISOString()
          });

          setAdminDialog({
            show: true,
            type: 'success',
            title: "申请拒绝成功",
            message: `已拒绝「${targetApp.username}」的入驻申请，并发送系统退信通知。`
          });
        } catch (err: any) {
          console.error("Failed to reject application:", err);
          setAdminDialog({
            show: true,
            type: 'error',
            title: "拒绝操作失败",
            message: "操作失败：" + (err.message || String(err))
          });
        } finally {
          setDialogLoading(false);
        }
      }
    });
  };

  const handleOpenBanFromReport = async (report: Report) => {
    const targetUid = report.targetUserId;
    if (!targetUid) {
      showAppToast('该举报缺少目标用户 ID，无法定位账号', 'error');
      return;
    }

    try {
      const targetUser =
        usersList.find((u) => u.uid === targetUid) || (await supabaseDb.getUserById(targetUid));
      if (!targetUser) {
        setAdminDialog({
          show: true,
          type: 'info',
          title: '未找到目标用户',
          message: '该用户账号可能已注销或不存在，您可点击「举报无效」归档此记录。',
        });
        return;
      }

      if (targetUser.role === 'owner' || isBootstrapOwnerEmail(targetUser.email)) {
        setAdminDialog({
          show: true,
          type: 'info',
          title: '无法封禁本站站长',
          message: '站长及核心管理员账号拥有系统安全特权，不支持执行封禁操作。',
        });
        return;
      }

      const currentBan = extractBanStatusFromRecord(targetUser);
      if (currentBan.isBanned) {
        setAdminDialog({
          show: true,
          type: 'confirm_role',
          title: '目标账号已处于封禁状态',
          message: `用户「${targetUser.username}」当前已被封禁（原因：${currentBan.reason || '违反社区规范'}）。\n是否直接将此项举报标记为「已封禁处置」并归档？`,
          onConfirm: async () => {
            setDialogLoading(true);
            try {
              const note = '目标账号已在封禁状态，举报已核实归档';
              await supabaseDb.updateReportStatus(report.id, 'resolved', note);
              const handledAt = new Date().toISOString();
              setReportsList((prev) =>
                prev.map((item) =>
                  item.id === report.id
                    ? { ...item, status: 'resolved', adminNote: note, handledAt }
                    : item
                )
              );
              setAdminDialog({
                show: true,
                type: 'success',
                title: '已归档处置',
                message: '已确认目标账号封禁状态并结案此项举报。',
              });
            } catch (err: any) {
              setAdminDialog({
                show: true,
                type: 'error',
                title: '操作失败',
                message: '操作失败：' + (err?.message || String(err)),
              });
            } finally {
              setDialogLoading(false);
            }
          },
        });
        return;
      }

      setBanModalReport(report);
      setBanModalUser(targetUser);
      setBanSelectedPreset(
        report.reportCategory === 'secondary_ban_evasion'
          ? '冒充他人/账号异常'
          : '违反社区规范'
      );
      setBanCustomReason(
        report.reportCategory === 'secondary_ban_evasion'
          ? `二次举报核查封禁（举报说明：${report.details || '已封禁人员开小号'}）`
          : `用户举报处置（${report.reason}）`
      );
      setBanDurationType(report.reportCategory === 'secondary_ban_evasion' ? 'permanent' : '7d');
      setBanCustomDays('14');
      setBanFormError(null);
    } catch (err: any) {
      showAppToast('获取目标用户档案失败：' + (err?.message || String(err)), 'error');
    }
  };

  const handleDismissReport = async (report: Report) => {
    const isUserReport = report.targetType === 'user';
    const targetDesc = isUserReport
      ? `用户「${report.targetUsername || report.targetUserId || '未知用户'}」`
      : `作品《${report.postTitle}》`;

    setAdminDialog({
      show: true,
      type: 'confirm_role',
      title: "判定举报无效",
      message: `确定要将针对${targetDesc}的举报（原因：${report.reason}）判定为「举报无效」吗？\n该操作仅将此举报归档，不会处罚被举报对象。`,
      onConfirm: async () => {
        setDialogLoading(true);
        try {
          const note = '管理员人工复核后判定为无效举报';
          await supabaseDb.updateReportStatus(report.id, 'invalid', note);
          const handledAt = new Date().toISOString();
          setReportsList((prev) =>
            prev.map((item) =>
              item.id === report.id
                ? { ...item, status: 'invalid', adminNote: note, handledAt }
                : item
            )
          );

          setAdminDialog({
            show: true,
            type: 'success',
            title: "判定成功",
            message: "已成功将该举报处理为「举报无效」。"
          });
        } catch (err: any) {
          console.error("Failed to dismiss report:", err);
          setAdminDialog({
            show: true,
            type: 'error',
            title: "操作失败",
            message: "操作失败：" + (err.message || String(err))
          });
        } finally {
          setDialogLoading(false);
        }
      }
    });
  };

  const handleResolveAndWarn = async (report: Report) => {
    const matchedPost = postsList.find(p => p.id === report.postId) || getCachedPostById(report.postId);
    const postTitle = matchedPost?.title || report.postTitle;

    setAdminDialog({
      show: true,
      type: 'confirm_delete',
      title: "删除博文并警告作者",
      message: `确定要针对作品《${postTitle}》执行违规处理吗？\n系统将执行：\n1. 彻底删除该博文\n2. 警告博文作者\n3. 将此举报标记为已处理。`,
      onConfirm: async () => {
        setDialogLoading(true);
        try {
          // 1. Delete the post
          await supabaseDb.deletePost(report.postId);
          setPostsList((prev) => prev.filter((p) => p.id !== report.postId));
          removeCachedPost(report.postId);
          invalidatePostCache(report.postId);

          // 2. Warn the author (send notification)
          const authorId = matchedPost?.authorId;
          if (authorId) {
            await supabaseDb.createNotification({
              recipientId: authorId,
              senderId: user?.uid || 'system',
              senderName: user?.username || '站长',
              senderAvatar: user?.avatar || '',
              type: 'system',
              title: '作品违规下架与警告通知 ⚠️',
              body: `抱歉，您的作品《${postTitle}》因涉嫌“${report.reason}”违规，已被管理员下架删除并通报警告。请严格遵守创作者守则，若再次发布违规作品，您的账号可能会被冻结。`,
              read: false,
              createdAt: new Date().toISOString()
            });
          }

          // 3. Update report status to resolved
          await supabaseDb.updateReportStatus(report.id, 'resolved');
          setReportsList((prev) =>
            prev.map((item) => (item.id === report.id ? { ...item, status: 'resolved' } : item))
          );

          setAdminDialog({
            show: true,
            type: 'success',
            title: "处理成功",
            message: `已成功下架违规作品《${postTitle}》、警告作者${matchedPost ? `「${matchedPost.authorName}」` : ''}，并将此项举报结案。`
          });
        } catch (err: any) {
          console.error("Failed to resolve report and delete post:", err);
          setAdminDialog({
            show: true,
            type: 'error',
            title: "操作失败",
            message: "操作失败：" + (err.message || String(err))
          });
        } finally {
          setDialogLoading(false);
        }
      }
    });
  };

  // Safe Guard checks
  if (!isOwner) {
    return (
      <div className="max-w-xl mx-auto mt-20 p-8 text-center bg-white rounded-2xl border border-gray-100 shadow-sm">
        <ShieldAlert className="h-12 w-12 text-rose-500 mx-auto mb-4" />
        <h3 className="text-lg font-bold text-gray-900 font-display">拒绝访问</h3>
        <p className="text-gray-500 mt-2 text-sm">此后台管理页面仅限本站创办人 (Owner) 访问！非特定管理者无法查看机密信息。</p>
        <button
          onClick={handleBackNavigation}
          className="mt-6 px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-semibold hover:bg-indigo-500 transition-colors shadow-sm cursor-pointer"
        >
          返回上一页
        </button>
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-8"
    >
      {/* Title Segment */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
        <div className="flex items-center gap-3">
          <button
            onClick={handleBackNavigation}
            className="p-2 rounded-lg bg-white border border-gray-100 text-gray-500 hover:text-gray-700 transition-colors shadow-sm cursor-pointer"
            title="返回上一页"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h1 className="text-2xl font-bold font-display text-gray-900 flex items-center gap-2">
              <Shield className="h-6 w-6 text-indigo-600" />
              后台管理系统 (Owner Mode)
            </h1>
            <p className="text-xs text-gray-500">
              审批作者资质、查看用户档案、编辑或下架任意博文。
            </p>
          </div>
        </div>

        {/* Tab filters + Manual Refresh */}
        <div className="flex items-center gap-2 w-full md:w-auto shrink-0 self-start md:self-auto">
          <div className="flex overflow-x-auto scrollbar-none bg-gray-100 p-1 rounded-xl shadow-inner flex-1 md:max-w-2xl gap-1">
            <button
              onClick={() => setActiveTab('users')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all shrink-0 cursor-pointer ${activeTab === 'users' ? 'bg-white text-indigo-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
            >
              <Users className="h-3.5 w-3.5" />
              用户管理{loadedTabs.users ? ` (${usersList.length})` : ''}
            </button>
            <button
              onClick={() => setActiveTab('posts')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all shrink-0 cursor-pointer ${activeTab === 'posts' ? 'bg-white text-indigo-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              文章总览{loadedTabs.posts ? ` (${postsList.length})` : ''}
            </button>
            <button
              onClick={() => setActiveTab('applications')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all shrink-0 cursor-pointer ${activeTab === 'applications' ? 'bg-white text-indigo-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
            >
              <FileText className="h-3.5 w-3.5" />
              申请审核{loadedTabs.applications ? ` (${applicationsList.filter(a => a.status === 'pending').length})` : ''}
            </button>
            <button
              onClick={() => setActiveTab('reports')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all shrink-0 cursor-pointer ${activeTab === 'reports' ? 'bg-white text-indigo-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              举报管理{loadedTabs.reports ? ` (${reportsList.filter(r => r.status === 'pending').length})` : ''}
            </button>
            <button
              onClick={() => setActiveTab('announcements')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all shrink-0 cursor-pointer ${activeTab === 'announcements' ? 'bg-white text-indigo-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
            >
              <Megaphone className="h-3.5 w-3.5" />
              公告管理{loadedTabs.announcements ? ` (${announcementsList.length})` : ''}
            </button>
            <button
              onClick={() => setActiveTab('events')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all shrink-0 cursor-pointer ${activeTab === 'events' ? 'bg-white text-indigo-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              活动管理
            </button>
            {/* [TEMP MIGRATION ENTRY - SAFE TO REMOVE AFTER MIGRATION] */}
            <button
              onClick={() => setActiveTab('migration')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all shrink-0 cursor-pointer ${activeTab === 'migration' ? 'bg-white text-indigo-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
            >
              <CloudUpload className="h-3.5 w-3.5" />
              图片迁移
            </button>
          </div>
          {activeTab !== 'events' && activeTab !== 'migration' && (
            <button
              type="button"
              onClick={() => {
                setLoadedTabs((prev) => ({ ...prev, [activeTab]: false }));
                setRefreshTrigger((t) => t + 1);
              }}
              title="刷新当前列表"
              className="p-2.5 rounded-xl bg-white border border-gray-200 text-gray-500 hover:text-indigo-600 hover:border-indigo-200 transition-colors shadow-2xs shrink-0 cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {(activeTab === 'users' && loadingUsers) ||
      (activeTab === 'posts' && loadingPosts) ||
      (activeTab === 'applications' && loadingApps) ||
      (activeTab === 'reports' && loadingReports) ||
      (activeTab === 'announcements' && loadingAnnouncements) ? (
        <div className="flex flex-col items-center justify-center py-20 bg-white border border-gray-100 rounded-3xl">
          <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
          <span className="text-xs text-gray-500 mt-4 font-semibold">正在同步管理数据...</span>
        </div>
      ) : activeTab === 'users' ? (
        /* Users Data Table Section */
        <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden text-left">
          <div className="p-5 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h3 className="font-display font-semibold text-gray-900">注册读者 & 本站作者列表</h3>
              <p className="text-xs text-gray-400 mt-1">
                可直接在列表操作中切换用户的角色 (Reader 读者 与 Author 作者)。
              </p>
            </div>
            
            {/* Search input bar */}
            <div className="relative max-w-xs w-full sm:w-64">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                <Search className="h-4 w-4" />
              </span>
              <input
                type="text"
                value={userSearch}
                onChange={(e) => {
                  setUserSearch(e.target.value);
                  setUserPage(1);
                }}
                placeholder="搜索用户名、邮箱或UID..."
                className="w-full pl-9 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-550 focus:bg-white transition-all text-gray-700"
              />
              {userSearch && (
                <button
                  onClick={() => {
                    setUserSearch('');
                    setUserPage(1);
                  }}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-655"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-gray-50/75 border-b border-gray-100 text-xs text-gray-500 font-bold uppercase tracking-wider">
                  <th className="py-4 px-6">用户名 & 头像</th>
                  <th className="py-4 px-6">电子邮箱</th>
                  <th className="py-4 px-6">当前角色</th>
                  <th className="py-4 px-6">注册日期</th>
                  <th className="py-4 px-6 text-right">角色变动操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-sm">
                {paginatedUsersList.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="text-center py-12 text-gray-400 italic text-xs">
                      {userSearch ? '未找到符合搜索条件的用户' : '暂无用户数据'}
                    </td>
                  </tr>
                ) : (
                  paginatedUsersList.map((target) => {
                    const banInfo = extractBanStatusFromRecord(target);
                    const isDeactivated = Boolean(target.isDeactivated || target.status === 'deactivated');
                    const tagMeta = (target.role === 'author' || target.role === 'owner') && !isDeactivated
                      ? getAuthorTagMeta(target.authorTag)
                      : null;
                    return (
                  <tr key={target.uid} className={`transition-colors ${isDeactivated ? 'bg-stone-50/70 opacity-75' : banInfo.isBanned ? 'bg-rose-50/25 hover:bg-rose-50/40' : 'hover:bg-gray-50/50'}`}>
                    <td className="py-4 px-6 flex items-center gap-3">
                      <img
                        src={getDisplayImageUrl(target.avatar, {
                          fallback: DEFAULT_AVATAR_FALLBACK_URL,
                          width: 112,
                          height: 112,
                          crop: 'fill',
                          quality: 'auto:good',
                        })}
                        alt={target.username}
                        className="h-9 w-9 rounded-full object-cover border border-gray-200 shrink-0"
                        referrerPolicy="no-referrer"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-gray-900 block truncate">
                            {isDeactivated ? '已注销用户' : target.username}
                          </span>
                          {isDeactivated && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-stone-200 text-stone-700 font-bold text-[10px] shrink-0">
                              已注销
                            </span>
                          )}
                        </div>
                        {banInfo.isBanned && !isDeactivated && (
                          <div className="mt-1 space-y-0.5 text-[11px] text-rose-700">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 font-bold text-[10px]">
                              <Clock className="h-3 w-3" />
                              已封禁 · {formatBanDurationRemaining(banInfo.bannedUntil)}
                            </span>
                            <p className="text-[11px] text-rose-700 line-clamp-1">
                              理由：{banInfo.reason || '违反社区规范'}
                            </p>
                            {banInfo.bannedUntil && (
                              <p className="text-[10px] text-rose-500 font-mono">
                                解封：{formatBannedUntilDateTime(banInfo.bannedUntil)}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="py-4 px-6 text-gray-600">{isDeactivated ? '—' : target.email}</td>
                    <td className="py-4 px-6">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold uppercase tracking-wide ${
                            isDeactivated ? 'bg-stone-100 text-stone-500' :
                            target.role === 'owner' ? 'bg-indigo-100 text-indigo-800' :
                            target.role === 'author' ? 'bg-emerald-100 text-emerald-800' :
                            'bg-gray-100 text-gray-700'
                          }`}>
                            {isDeactivated ? '已注销账号' :
                             target.role === 'owner' ? '创办者/超级管理员' :
                             target.role === 'author' ? (
                               target.level === 'vip' ? '👑 特邀作家' :
                               target.level === 'signed' ? '✒️ 签约作家' :
                               '📖 普通作家'
                             ) : '普通读者'}
                          </span>
                          {tagMeta && (
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold ${tagMeta.badgeClass}`}>
                              {tagMeta.label}
                            </span>
                          )}
                        </div>
                        
                        {target.role === 'author' && !isDeactivated && (
                          <div className="flex items-center gap-1 mt-1">
                            <span className="text-[10px] font-bold text-gray-400">等级:</span>
                            <select
                              value={target.level || 'normal'}
                              onChange={async (e) => {
                                const nextLevel = e.target.value as 'normal' | 'signed' | 'vip';
                                try {
                                  await supabaseDb.updateUser(target.uid, { level: nextLevel });
                                  setUsersList((prev) =>
                                    prev.map((u) => (u.uid === target.uid ? { ...u, level: nextLevel } : u))
                                  );
                                } catch (err: any) {
                                  showAppToast("更新作者等级失败：" + err.message, "error");
                                }
                              }}
                              className="text-[10px] font-bold text-indigo-600 bg-indigo-50 border border-indigo-200/50 rounded px-1.5 py-0.5 focus:outline-none"
                            >
                              <option value="normal">普通作者</option>
                              <option value="signed">签约作者</option>
                              <option value="vip">特邀作者</option>
                            </select>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="py-4 px-6 text-gray-400 font-mono text-xs">
                      {new Date(target.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-4 px-6 text-right">
                      {isDeactivated ? (
                        <span className="text-xs text-stone-400 italic font-semibold">账号已永久注销</span>
                      ) : target.role === 'owner' ? (
                        <span className="text-xs text-gray-400 italic font-semibold">超级管理员（我）</span>
                      ) : (
                        <div className="flex justify-end items-center gap-2">
                          <button
                            onClick={() => handleRoleToggle(target)}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-bold transition-all shadow-sm cursor-pointer ${
                              target.role === 'reader' 
                                ? 'bg-indigo-600 border-indigo-700 hover:bg-indigo-550 text-white' 
                                : 'bg-white border-gray-200 hover:border-gray-300 text-gray-700'
                            }`}
                          >
                            <KeyRound className="h-3 w-3" />
                            {target.role === 'reader' ? '晋升授权作者' : '解除作者授权'}
                          </button>

                          <button
                            onClick={() => handleFreezeToggle(target)}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-bold transition-all shadow-sm cursor-pointer ${
                              banInfo.isBanned
                                ? 'bg-emerald-50 border-emerald-200 hover:bg-emerald-100 text-emerald-700'
                                : 'bg-rose-50 border-rose-200 hover:bg-rose-100 text-rose-700'
                            }`}
                          >
                            <ShieldAlert className="h-3 w-3" />
                            {banInfo.isBanned ? '解除封禁' : '封禁账户'}
                          </button>

                          <button
                            onClick={() => handleMuteToggle(target)}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-bold transition-all shadow-sm cursor-pointer ${
                              target.isMuted
                                ? 'bg-amber-50 border-amber-100 hover:bg-amber-100 text-amber-700'
                                : 'bg-zinc-50 border-zinc-100 hover:bg-zinc-100 text-zinc-750'
                            }`}
                          >
                            {target.isMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                            {target.isMuted ? '解除禁言' : '禁言限制'}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                    );
                  }))}
              </tbody>
            </table>
          </div>

          {/* Mobile Card Layout */}
          <div className="block md:hidden space-y-4 p-4 bg-gray-50/30">
            {paginatedUsersList.length === 0 ? (
              <div className="text-center py-12 text-gray-400 italic text-xs bg-white rounded-2xl border border-gray-100">
                {userSearch ? '未找到符合搜索条件的用户' : '暂无用户数据'}
              </div>
            ) : (
              paginatedUsersList.map((target) => {
                const banInfo = extractBanStatusFromRecord(target);
                const isDeactivated = Boolean(target.isDeactivated || target.status === 'deactivated');
                const tagMeta = (target.role === 'author' || target.role === 'owner') && !isDeactivated
                  ? getAuthorTagMeta(target.authorTag)
                  : null;
                return (
                <div key={target.uid} className={`p-4 rounded-xl border shadow-sm space-y-3 ${isDeactivated ? 'bg-stone-50/75 border-stone-200 opacity-75' : banInfo.isBanned ? 'bg-rose-50/35 border-rose-200' : 'bg-white border-gray-100'}`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <img
                        src={getDisplayImageUrl(target.avatar, {
                          fallback: DEFAULT_AVATAR_FALLBACK_URL,
                          width: 112,
                          height: 112,
                          crop: 'fill',
                          quality: 'auto:good',
                        })}
                        alt={target.username}
                        className="h-9 w-9 rounded-full object-cover border border-gray-200"
                        referrerPolicy="no-referrer"
                      />
                      <div>
                        <div className="flex items-center gap-1.5">
                          <h4 className="font-bold text-gray-950 text-sm">
                            {isDeactivated ? '已注销用户' : target.username}
                          </h4>
                          {isDeactivated && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-stone-200 text-stone-700 font-bold text-[9px]">
                              已注销
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-gray-400 font-mono">{new Date(target.createdAt).toLocaleDateString()} 注册</p>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${
                        isDeactivated ? 'bg-stone-100 text-stone-500' :
                        target.role === 'owner' ? 'bg-indigo-100 text-indigo-800' :
                        target.role === 'author' ? 'bg-emerald-100 text-emerald-800' :
                        'bg-gray-100 text-gray-700'
                      }`}>
                        {isDeactivated ? '已注销' :
                         target.role === 'owner' ? '管理员' : 
                         target.role === 'author' ? (
                           target.level === 'vip' ? '👑 特邀作者' :
                           target.level === 'signed' ? '✒️ 签约作者' :
                           '📖 普通作者'
                         ) : '读者'}
                      </span>

                      {tagMeta && (
                        <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold ${tagMeta.badgeClass}`}>
                          {tagMeta.label}
                        </span>
                      )}

                      {target.role === 'author' && !isDeactivated && (
                        <select
                          value={target.level || 'normal'}
                          onChange={async (e) => {
                            const nextLevel = e.target.value as 'normal' | 'signed' | 'vip';
                            try {
                              await supabaseDb.updateUser(target.uid, { level: nextLevel });
                              setUsersList((prev) =>
                                prev.map((u) => (u.uid === target.uid ? { ...u, level: nextLevel } : u))
                              );
                            } catch (err: any) {
                              showAppToast("更新作者等级失败：" + err.message, "error");
                            }
                          }}
                          className="text-[9px] font-bold text-indigo-600 bg-indigo-50 border border-indigo-200/40 rounded px-1 py-0.5 focus:outline-none mt-1"
                        >
                          <option value="normal">普通作者</option>
                          <option value="signed">签约作者</option>
                          <option value="vip">特邀作者</option>
                        </select>
                      )}
                    </div>
                  </div>

                  {banInfo.isBanned && !isDeactivated && (
                    <div className="rounded-xl bg-rose-50 border border-rose-200/80 p-2.5 text-[11px] text-rose-800 space-y-1">
                      <div className="flex items-center justify-between gap-2 font-bold">
                        <span className="inline-flex items-center gap-1 text-rose-700">
                          <Clock className="h-3 w-3 shrink-0" />
                          已封禁 · {formatBanDurationRemaining(banInfo.bannedUntil)}
                        </span>
                        {banInfo.bannedUntil && (
                          <span className="text-[10px] font-mono text-rose-600">
                            {formatBannedUntilDateTime(banInfo.bannedUntil)} 解封
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-rose-700 leading-snug">
                        封禁理由：{banInfo.reason || '违反社区规范'}
                      </p>
                    </div>
                  )}
                  
                  <div className="text-xs text-gray-650 border-t border-gray-100 pt-2.5 flex items-center justify-between gap-2">
                    <span className="truncate max-w-[150px] font-medium">{isDeactivated ? '—' : target.email}</span>
                    <div className="flex flex-wrap gap-2.5">
                      {isDeactivated ? (
                        <span className="text-[11px] text-stone-400 italic font-semibold">账号已永久注销</span>
                      ) : target.role === 'owner' ? (
                        <span className="text-[11px] text-gray-400 italic font-semibold">超级管理员（我）</span>
                      ) : (
                        <>
                          <button
                            onClick={() => handleRoleToggle(target)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-all shadow-sm cursor-pointer ${
                              target.role === 'reader' 
                                ? 'bg-indigo-600 border-indigo-700 hover:bg-indigo-550 text-white' 
                                : 'bg-white border-gray-200 hover:border-gray-300 text-gray-700'
                            }`}
                          >
                            <KeyRound className="h-3 w-3" />
                            {target.role === 'reader' ? '晋升作者' : '解除授权'}
                          </button>

                          <button
                            onClick={() => handleFreezeToggle(target)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-all shadow-sm cursor-pointer ${
                              banInfo.isBanned
                                ? 'bg-emerald-50 border-emerald-200 hover:bg-emerald-100 text-emerald-700'
                                : 'bg-rose-50 border-rose-200 hover:bg-rose-100 text-rose-700'
                            }`}
                          >
                            <ShieldAlert className="h-3 w-3" />
                            {banInfo.isBanned ? '解封' : '封禁'}
                          </button>

                          <button
                            onClick={() => handleMuteToggle(target)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-all shadow-sm cursor-pointer ${
                              target.isMuted
                                ? 'bg-amber-50 border-amber-100 hover:bg-amber-100 text-amber-700'
                                : 'bg-zinc-50 border-zinc-100 hover:bg-zinc-100 text-zinc-750'
                            }`}
                          >
                            {target.isMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                            {target.isMuted ? '解禁' : '禁言'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                );
              })
            )}
          </div>

          {/* Pagination Footer */}
          {totalUserPages > 1 && (
            <div className="p-4 border-t border-gray-100 flex flex-col sm:flex-row items-center justify-between gap-3 bg-gray-50/50">
              <span className="text-xs text-gray-500 font-semibold">
                第 {userPage} / {totalUserPages} 页 (共 {filteredUsersList.length} 位用户)
              </span>
              <div className="flex items-center gap-2">
                <button
                  disabled={userPage === 1}
                  onClick={() => setUserPage(p => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                >
                  上一页
                </button>
                <div className="flex items-center gap-1">
                  {Array.from({ length: totalUserPages }, (_, i) => i + 1)
                    .filter(page => {
                      return page === 1 || page === totalUserPages || Math.abs(page - userPage) <= 1;
                    })
                    .map((page, idx, arr) => {
                      const showEllipsis = idx > 0 && page - arr[idx - 1] > 1;
                      return (
                        <div key={page} className="flex items-center gap-1">
                          {showEllipsis && <span className="text-gray-400 text-xs px-1">...</span>}
                          <button
                            onClick={() => setUserPage(page)}
                            className={`h-7 w-7 flex items-center justify-center rounded-lg text-xs font-bold transition-all ${
                              userPage === page
                                ? 'bg-indigo-600 text-white shadow-xs'
                                : 'text-gray-655 hover:bg-gray-100'
                            }`}
                          >
                            {page}
                          </button>
                        </div>
                      );
                    })}
                </div>
                <button
                  disabled={userPage === totalUserPages}
                  onClick={() => setUserPage(p => Math.min(totalUserPages, p + 1))}
                  className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                >
                  下一页
                </button>
              </div>
            </div>
          )}
        </div>
      ) : activeTab === 'posts' ? (
        /* Posts Admin Table Section */
        <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden">
          <div className="p-5 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 text-left">
            <div>
              <h3 className="font-display font-semibold text-gray-900">全站博文 & 草稿管理列表</h3>
              <p className="text-xs text-gray-400 mt-1">
                查看或永久删除站内存在的任何文章。
              </p>
            </div>

            {/* Search input bar */}
            <div className="relative max-w-xs w-full sm:w-64">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                <Search className="h-4 w-4" />
              </span>
              <input
                type="text"
                value={postSearch}
                onChange={(e) => setPostSearch(e.target.value)}
                placeholder="搜索博文标题、作者或ID..."
                className="w-full pl-9 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-550 focus:bg-white transition-all text-gray-700"
              />
              {postSearch && (
                <button
                  onClick={() => setPostSearch('')}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-655"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-gray-50/75 border-b border-gray-100 text-xs text-gray-500 font-bold uppercase tracking-wider">
                  <th className="py-4 px-6">配图 & 博文标题</th>
                  <th className="py-4 px-6">创作者</th>
                  <th className="py-4 px-6">发布状态</th>
                  <th className="py-4 px-6">点赞数</th>
                  <th className="py-4 px-6">创建时间</th>
                  <th className="py-4 px-6 text-right">管理操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-sm">
                {filteredPostsList.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center py-12 text-gray-400 italic text-xs">
                      {postSearch ? '未找到符合搜索条件的博文' : '暂无博文数据'}
                    </td>
                  </tr>
                ) : (
                  filteredPostsList.map((post) => (
                  <tr key={post.id} className="hover:bg-gray-50/50 transition-colors">
                    <td className="py-4 px-6">
                      <div className="flex items-center gap-3">
                        <div className="h-10 w-16 rounded overflow-hidden border border-gray-200 shrink-0">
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
                        <button
                          onClick={() => onSelectPost(post.id)}
                          className="font-semibold text-gray-900 hover:text-indigo-650 hover:underline text-left outline-none line-clamp-1 flex items-center gap-1.5"
                        >
                          {post.isR18 && (
                            <span className="shrink-0 bg-rose-100 text-rose-700 text-[9px] font-extrabold px-1.5 py-0.5 rounded-md uppercase tracking-wider font-mono">
                              R18
                            </span>
                          )}
                          <span>{post.title}</span>
                        </button>
                      </div>
                    </td>
                    <td className="py-4 px-6 text-gray-600 font-medium">{post.authorName}</td>
                    <td className="py-4 px-6">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold ${
                        post.status === 'published' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                      }`}>
                        {post.status === 'published' ? '公开文案' : '草稿备忘'}
                      </span>
                    </td>
                    <td className="py-4 px-6 font-semibold text-gray-700">{post.likes || 0}</td>
                    <td className="py-4 px-6 text-gray-400 font-mono text-xs">
                      {new Date(post.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-4 px-6 text-right space-x-2">
                      {post.status === 'published' && (
                        <button
                          onClick={() => handleToggleRecommend(post)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border transition-all font-semibold text-xs shadow-sm cursor-pointer ${
                            post.isRecommended && post.recommendedAt && (new Date().getTime() - new Date(post.recommendedAt).getTime() < 48 * 60 * 60 * 1000)
                              ? 'bg-amber-100 border-amber-200 text-amber-800 hover:bg-amber-200'
                              : 'bg-white border-amber-200 text-amber-700 hover:bg-amber-50'
                          }`}
                        >
                          <Star className={`h-3.5 w-3.5 ${post.isRecommended ? 'fill-amber-500 text-amber-600' : ''}`} />
                          {post.isRecommended && post.recommendedAt && (new Date().getTime() - new Date(post.recommendedAt).getTime() < 48 * 60 * 60 * 1000) ? '取消推荐' : '站长推荐'}
                        </button>
                      )}
                      <button
                        onClick={() => handlePostDelete(post)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-100 text-rose-600 hover:bg-rose-100 transition-all font-semibold text-xs shadow-sm cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        下架删除
                      </button>
                    </td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>

          {/* Mobile Card Layout */}
          <div className="block md:hidden space-y-4 p-4 bg-gray-50/30">
            {filteredPostsList.length === 0 ? (
              <div className="text-center py-12 text-gray-400 italic text-xs bg-white rounded-2xl border border-gray-100">
                {postSearch ? '未找到符合搜索条件的博文' : '暂无博文数据'}
              </div>
            ) : (
              filteredPostsList.map((post) => (
                <div key={post.id} className="bg-white p-4 rounded-xl border border-gray-100 shadow-sm space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="h-10 w-16 rounded overflow-hidden border border-gray-200 shrink-0">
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
                        <button
                          onClick={() => onSelectPost(post.id)}
                          className="font-bold text-gray-950 text-xs text-left hover:underline line-clamp-1 flex items-center gap-1.5"
                        >
                          {post.isR18 && (
                            <span className="shrink-0 bg-rose-100 text-rose-700 text-[9px] font-extrabold px-1.5 py-0.5 rounded-md uppercase tracking-wider font-mono">
                              R18
                            </span>
                          )}
                          <span>{post.title}</span>
                        </button>
                        <p className="text-[10px] text-gray-400 mt-1">
                          作者: <span className="font-semibold text-gray-600">{post.authorName}</span>
                        </p>
                      </div>
                    </div>
                    
                    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${
                      post.status === 'published' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                    }`}>
                      {post.status === 'published' ? '公开' : '草稿'}
                    </span>
                  </div>
                  
                  <div className="text-[11px] text-gray-500 border-t border-gray-100 pt-2.5 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <span className="font-mono">📅 {new Date(post.createdAt).toLocaleDateString()}</span>
                      <span>❤️ {post.likes || 0} 赞</span>
                    </div>
                    
                    <div className="flex items-center gap-2">
                      {post.status === 'published' && (
                        <button
                          onClick={() => handleToggleRecommend(post)}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border transition-all font-semibold text-[11px] shadow-sm cursor-pointer ${
                            post.isRecommended && post.recommendedAt && (new Date().getTime() - new Date(post.recommendedAt).getTime() < 48 * 60 * 60 * 1000)
                              ? 'bg-amber-100 border-amber-200 text-amber-800'
                              : 'bg-white border-amber-200 text-amber-700'
                          }`}
                        >
                          <Star className={`h-3 w-3 ${post.isRecommended ? 'fill-amber-500 text-amber-600' : ''}`} />
                          推荐
                        </button>
                      )}
                      <button
                        onClick={() => handlePostDelete(post)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 border border-rose-100 text-rose-600 hover:bg-rose-100 transition-all font-semibold text-[11px] shadow-sm cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                        删除
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : activeTab === 'applications' ? (
        /* Applications Admin Table Section */
        <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden text-left font-sans">
          <div className="p-5 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h3 className="font-display font-semibold text-gray-900">作者入驻审批中心</h3>
              <p className="text-xs text-gray-400 mt-1">
                审批站内读者升级为作者的申请。批准申请将会自动变更其角色，并同步发送系统贺信。
              </p>
            </div>

            {/* Search bar */}
            <div className="relative max-w-xs w-full sm:w-64">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                <Search className="h-4 w-4" />
              </span>
              <input
                type="text"
                value={appSearch}
                onChange={(e) => setAppSearch(e.target.value)}
                placeholder="搜索申请人用户名、邮箱..."
                className="w-full pl-9 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-550 focus:bg-white transition-all text-gray-700"
              />
              {appSearch && (
                <button
                  onClick={() => setAppSearch('')}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-655"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-gray-50/75 border-b border-gray-100 text-xs text-gray-500 font-bold uppercase tracking-wider">
                  <th className="py-4 px-6">申请用户</th>
                  <th className="py-4 px-6">申请理由 (Bio)</th>
                  <th className="py-4 px-6">个人简介/代表作</th>
                  <th className="py-4 px-6">申请状态</th>
                  <th className="py-4 px-6">申请时间</th>
                  <th className="py-4 px-6 text-right">审核操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-sm">
                {filteredApplicationsList.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center py-12 text-gray-400 italic text-xs">
                      {appSearch ? '未找到符合搜索条件的申请' : '暂无任何作者入驻申请记录'}
                    </td>
                  </tr>
                ) : (
                  filteredApplicationsList.map((app) => (
                    <tr key={app.id} className="hover:bg-gray-50/50 transition-colors">
                      <td className="py-4 px-6">
                        <div>
                          <span className="font-bold text-gray-900 block">{app.username}</span>
                          <span className="text-[10px] text-gray-400 font-mono">{app.email}</span>
                        </div>
                      </td>
                      <td className="py-4 px-6 text-gray-650 max-w-xs break-words font-medium leading-relaxed">
                        {app.bio}
                      </td>
                      <td className="py-4 px-6 text-gray-650 max-w-xs break-words font-medium leading-relaxed">
                        {app.sampleContent || <span className="text-gray-300 italic">未填写</span>}
                      </td>
                      <td className="py-4 px-6">
                        <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          app.status === 'approved' ? 'bg-emerald-100 text-emerald-800' :
                          app.status === 'rejected' ? 'bg-rose-100 text-rose-800' :
                          'bg-amber-100 text-amber-800 animate-pulse'
                        }`}>
                          {app.status === 'approved' ? '已批准' :
                           app.status === 'rejected' ? '已拒绝' : '待审核'}
                        </span>
                      </td>
                      <td className="py-4 px-6 text-gray-400 font-mono text-xs">
                        {new Date(app.createdAt).toLocaleString()}
                      </td>
                      <td className="py-4 px-6 text-right">
                        {app.status === 'pending' ? (
                          <div className="flex justify-end gap-2 flex-wrap md:flex-nowrap">
                            {onStartChat && (
                              <button
                                onClick={() => onStartChat(app.userId)}
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-600 hover:bg-indigo-100 transition-all font-semibold text-xs shadow-3xs cursor-pointer"
                                title="发起私信与申请人发起面试沟通"
                              >
                                <MessageSquare className="h-3.5 w-3.5" />
                                私信面试
                              </button>
                            )}
                            <button
                              onClick={() => handleApproveApplication(app)}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-emerald-50 border border-emerald-100 text-emerald-600 hover:bg-emerald-100 transition-all font-semibold text-xs shadow-3xs cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" />
                              直接批准
                            </button>
                            <button
                              onClick={() => handleRejectApplication(app)}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-rose-50 border border-rose-100 text-rose-600 hover:bg-rose-100 transition-all font-semibold text-xs shadow-3xs cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                              直接拒绝
                            </button>
                          </div>
                        ) : app.status === 'rejected' && (app as any).rejectReason ? (
                          <span className="text-rose-500 font-medium text-xs block truncate max-w-[150px]" title={(app as any).rejectReason}>
                            拒绝理由：{(app as any).rejectReason}
                          </span>
                        ) : (
                          <span className="text-gray-400 text-xs">无可用操作</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Applications Cards */}
          <div className="block md:hidden space-y-4 p-4 bg-gray-50/30">
            {filteredApplicationsList.length === 0 ? (
              <div className="text-center py-12 text-gray-400 italic text-xs bg-white rounded-2xl border border-gray-100">
                {appSearch ? '未找到符合搜索条件的申请' : '暂无任何作者入驻申请记录'}
              </div>
            ) : (
              filteredApplicationsList.map((app) => (
                <div key={app.id} className="bg-white p-4 rounded-xl border border-gray-100 shadow-sm space-y-3">
                  <div className="flex items-start justify-between gap-2 border-b border-gray-50 pb-2.5">
                    <div>
                      <span className="font-bold text-gray-900 block text-xs">{app.username}</span>
                      <span className="text-[10px] text-gray-400 font-mono">{app.email}</span>
                    </div>
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold ${
                      app.status === 'approved' ? 'bg-emerald-100 text-emerald-800' :
                      app.status === 'rejected' ? 'bg-rose-100 text-rose-800' :
                      'bg-amber-100 text-amber-800 animate-pulse'
                    }`}>
                      {app.status === 'approved' ? '已通过' :
                       app.status === 'rejected' ? '已拒绝' : '待审核'}
                    </span>
                  </div>

                  <div className="text-xs text-gray-650 space-y-1">
                    <p><span className="font-bold text-gray-800">申请理由：</span>{app.bio}</p>
                    {app.sampleContent && <p><span className="font-bold text-gray-800">创作代表作/简介：</span>{app.sampleContent}</p>}
                    {app.status === 'rejected' && (app as any).rejectReason && (
                      <p className="bg-rose-50 text-rose-800 p-2 rounded-lg text-[11px] mt-1.5 leading-relaxed">
                        <span className="font-bold">站长拒绝原因：</span>{(app as any).rejectReason}
                      </p>
                    )}
                    <p className="text-[9px] text-gray-400 font-mono pt-1.5">提交时间：{new Date(app.createdAt).toLocaleString()}</p>
                  </div>

                  {app.status === 'pending' && (
                    <div className="pt-2.5 border-t border-gray-50 flex flex-col gap-2">
                      {onStartChat && (
                        <button
                          onClick={() => onStartChat(app.userId)}
                          className="w-full inline-flex justify-center items-center gap-1 py-2 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-600 font-semibold text-xs shadow-sm cursor-pointer"
                        >
                          <MessageSquare className="h-3 w-3" />
                          私信面试
                        </button>
                      )}
                      <div className="flex gap-2 w-full">
                        <button
                          onClick={() => handleApproveApplication(app)}
                          className="flex-1 inline-flex justify-center items-center gap-1 py-2 rounded-lg bg-emerald-650 hover:bg-emerald-700 text-white font-semibold text-xs shadow-sm cursor-pointer"
                        >
                          <Check className="h-3 w-3" />
                          批准
                        </button>
                        <button
                          onClick={() => handleRejectApplication(app)}
                          className="flex-1 inline-flex justify-center items-center gap-1 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs shadow-sm cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                          拒绝
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      ) : activeTab === 'announcements' ? (
        /* Announcements Admin Panel */
        <div className="space-y-6 text-left font-sans animate-fade-in">
          <div className="bg-white border border-gray-100 rounded-2xl p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h3 className="font-display font-semibold text-lg text-gray-900 flex items-center gap-2">
                <Megaphone className="h-5 w-5 text-indigo-600 animate-pulse" />
                系统公告发布与管理
              </h3>
              <p className="text-xs text-gray-400 mt-1">
                发布全局置顶的系统公告，支持实时修改、下线、或彻底删除。
              </p>
            </div>
            <button
              onClick={() => {
                setEditingAnnouncement(null);
                setAnnouncementTitle('');
                setAnnouncementContent('');
                setAnnouncementActive(true);
                setShowAnnouncementForm(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold shadow-sm transition-all cursor-pointer self-start md:self-auto"
            >
              <Megaphone className="h-3.5 w-3.5" />
              发布新公告
            </button>
          </div>

          {/* Announcement Editing Form Modal */}
          {showAnnouncementForm && (
            <div className="bg-white border border-indigo-100 rounded-2xl p-6 shadow-md space-y-4 animate-fade-in">
              <h4 className="font-display font-bold text-sm text-gray-900">
                {editingAnnouncement ? '📝 编辑公告' : '📣 新建公告'}
              </h4>
              <form onSubmit={handleSaveAnnouncement} className="space-y-4">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-gray-500 uppercase">公告标题</label>
                  <input
                    type="text"
                    required
                    value={announcementTitle}
                    onChange={(e) => setAnnouncementTitle(e.target.value)}
                    placeholder="请输入简明醒目的公告标题"
                    className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-xs focus:ring-1 focus:ring-indigo-500 focus:bg-white outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-gray-500 uppercase">公告详细内容</label>
                  <textarea
                    required
                    rows={4}
                    value={announcementContent}
                    onChange={(e) => setAnnouncementContent(e.target.value)}
                    placeholder="请输入公告内容，支持换行..."
                    className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-xs focus:ring-1 focus:ring-indigo-500 focus:bg-white outline-none resize-none font-sans"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="announcement-active"
                    checked={announcementActive}
                    onChange={(e) => setAnnouncementActive(e.target.checked)}
                    className="h-4 w-4 rounded text-indigo-600 border-gray-300 focus:ring-indigo-500"
                  />
                  <label htmlFor="announcement-active" className="text-xs text-gray-650 cursor-pointer select-none">
                    立即使此公告在首页对所有读者生效置顶
                  </label>
                </div>
                <div className="flex gap-2 justify-end pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAnnouncementForm(false)}
                    className="px-4 py-2 bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 rounded-lg text-xs font-semibold cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={dialogLoading}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                  >
                    {dialogLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    确认保存
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Announcements Lists */}
          <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden">
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-gray-50/75 border-b border-gray-100 text-xs text-gray-500 font-bold uppercase tracking-wider">
                    <th className="py-4 px-6">公告标题</th>
                    <th className="py-4 px-6">公告内容摘要</th>
                    <th className="py-4 px-6">发布时间</th>
                    <th className="py-4 px-6">显示状态</th>
                    <th className="py-4 px-6 text-right">管理操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-sm">
                  {announcementsList.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="text-center py-12 text-gray-400 italic text-xs">
                        暂无任何发布过的系统公告记录
                      </td>
                    </tr>
                  ) : (
                    announcementsList.map((ann) => (
                      <tr key={ann.id} className="hover:bg-gray-50/50 transition-colors">
                        <td className="py-4 px-6 font-bold text-gray-900 max-w-xs truncate">{ann.title}</td>
                        <td className="py-4 px-6 text-gray-550 text-xs max-w-sm truncate whitespace-pre-wrap">{ann.content}</td>
                        <td className="py-4 px-6 text-gray-400 font-mono text-xs">
                          {new Date(ann.createdAt).toLocaleString()}
                        </td>
                        <td className="py-4 px-6">
                          <button
                            onClick={() => handleToggleAnnouncementActive(ann)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer transition-colors ${
                              ann.active ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200' : 'bg-gray-100 text-gray-550 hover:bg-gray-200'
                            }`}
                          >
                            {ann.active ? '置顶展示中' : '已下线隐藏'}
                          </button>
                        </td>
                        <td className="py-4 px-6 text-right space-x-2">
                          <button
                            onClick={() => handleEditAnnouncementClick(ann)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-650 hover:bg-indigo-100 transition-all font-semibold text-xs shadow-3xs cursor-pointer"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            编辑
                          </button>
                          <button
                            onClick={() => handleDeleteAnnouncement(ann.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-100 text-rose-600 hover:bg-rose-100 transition-all font-semibold text-xs shadow-3xs cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            彻底删除
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards View */}
            <div className="block md:hidden space-y-4 p-4 bg-gray-50/30">
              {announcementsList.length === 0 ? (
                <div className="text-center py-12 text-gray-400 italic text-xs bg-white rounded-2xl border border-gray-100">
                  暂无任何系统公告记录
                </div>
              ) : (
                announcementsList.map((ann) => (
                  <div key={ann.id} className="bg-white p-4 rounded-xl border border-gray-100 shadow-sm space-y-3">
                    <div className="flex items-start justify-between gap-2 border-b border-gray-50 pb-2">
                      <h4 className="font-bold text-gray-950 text-xs line-clamp-1">{ann.title}</h4>
                      <span className={`inline-flex px-1.5 py-0.5 rounded text-[9px] font-bold ${
                        ann.active ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-550'
                      }`}>
                        {ann.active ? '展示中' : '下线'}
                      </span>
                    </div>
                    <p className="text-gray-500 text-[11px] leading-relaxed line-clamp-3 whitespace-pre-wrap">{ann.content}</p>
                    <div className="text-[10px] text-gray-400 font-mono pt-1 flex items-center justify-between">
                      <span>{new Date(ann.createdAt).toLocaleDateString()}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => handleEditAnnouncementClick(ann)}
                          className="px-2 py-1 bg-indigo-50 border border-indigo-100 text-indigo-650 rounded-lg text-[10px] font-bold cursor-pointer"
                        >
                          编辑
                        </button>
                        <button
                          onClick={() => handleDeleteAnnouncement(ann.id)}
                          className="px-2 py-1 bg-rose-50 border border-rose-100 text-rose-600 rounded-lg text-[10px] font-bold cursor-pointer"
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : activeTab === 'events' ? (
        <AdminEventsTab />
      ) : activeTab === 'migration' ? (
        /* [TEMP MIGRATION ENTRY - SAFE TO REMOVE AFTER MIGRATION] */
        <Base64MigrationPanel />
      ) : (
        /* Reports Admin Table Section */
        <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden text-left font-sans">
          <div className="p-5 border-b border-gray-100 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <h3 className="font-display font-semibold text-gray-900">举报审核与二次封禁审计中心</h3>
                <p className="text-xs text-gray-400 mt-1">
                  集中核查博文举报、用户主页举报与二次举报（防封禁开小号）自动联动封禁日志，支持审阅 Cloudinary 截图证据并处置。
                </p>
              </div>

              {/* Search bar */}
              <div className="relative max-w-xs w-full sm:w-64">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                  <Search className="h-4 w-4" />
                </span>
                <input
                  type="text"
                  value={reportSearch}
                  onChange={(e) => setReportSearch(e.target.value)}
                  placeholder="搜索用户名、原因、UID、博文..."
                  className="w-full pl-9 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-550 focus:bg-white transition-all text-gray-700"
                />
                {reportSearch && (
                  <button
                    onClick={() => setReportSearch('')}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-655"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Filter Chips */}
            <div className="flex flex-wrap items-center gap-2">
              {([
                { id: 'all', label: `全部记录 (${reportsList.length})` },
                { id: 'pending', label: `待核查 (${reportsList.filter((r) => r.status === 'pending').length})` },
                {
                  id: 'secondary',
                  label: `二次举报/联动封禁 (${reportsList.filter((r) => r.reportCategory === 'secondary_ban_evasion' || r.autoHandled).length})`,
                },
                { id: 'handled', label: `已处理 (${reportsList.filter((r) => r.status !== 'pending').length})` },
              ] as const).map((chip) => {
                const active = reportFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setReportFilter(chip.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                      active
                        ? 'bg-indigo-600 border-indigo-600 text-white shadow-2xs'
                        : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-gray-50/75 border-b border-gray-100 text-xs text-gray-500 font-bold uppercase tracking-wider">
                  <th className="py-4 px-5">举报对象</th>
                  <th className="py-4 px-5">类型与原因</th>
                  <th className="py-4 px-5">说明与截图证据</th>
                  <th className="py-4 px-5">举报人 / 时间</th>
                  <th className="py-4 px-5">处理状态</th>
                  <th className="py-4 px-5 text-right">审核操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-sm">
                {filteredReportsList.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center py-12 text-gray-400 italic text-xs">
                      {reportSearch || reportFilter !== 'all' ? '未找到符合筛选条件的举报记录' : '暂无任何举报记录'}
                    </td>
                  </tr>
                ) : (
                  filteredReportsList.map((report) => {
                    const isUserReport = report.targetType === 'user';
                    const isSecondary = report.reportCategory === 'secondary_ban_evasion';
                    const evidenceUrls = report.evidenceUrls || [];
                    return (
                      <tr key={report.id} className="hover:bg-gray-50/50 transition-colors align-top">
                        <td className="py-4 px-5">
                          {isUserReport ? (
                            <div className="flex items-start gap-2.5">
                              <img
                                src={getDisplayImageUrl(report.targetUserAvatar, {
                                  fallback: DEFAULT_AVATAR_FALLBACK_URL,
                                  width: 80,
                                  height: 80,
                                  crop: 'fill',
                                })}
                                alt={report.targetUsername || '被举报用户'}
                                className="h-9 w-9 rounded-full object-cover border border-gray-200 shrink-0"
                                referrerPolicy="no-referrer"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (report.targetUserId && onSelectAuthor) {
                                        onSelectAuthor(report.targetUserId);
                                      }
                                    }}
                                    className="font-bold text-indigo-600 hover:text-indigo-800 hover:underline text-left text-xs flex items-center gap-1 cursor-pointer"
                                    title="查看该用户公开主页"
                                  >
                                    <span>{report.targetUsername || '未知用户'}</span>
                                    <ExternalLink className="h-3 w-3 shrink-0" />
                                  </button>
                                  <span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 text-[10px] font-bold">
                                    {report.targetUserRole === 'author'
                                      ? '作者'
                                      : report.targetUserRole === 'owner'
                                        ? '站长'
                                        : '读者'}
                                  </span>
                                </div>
                                {report.targetUserId && (
                                  <span className="text-[10px] text-gray-400 font-mono block mt-0.5">
                                    UID: {report.targetUserId.slice(0, 12)}...
                                  </span>
                                )}
                                {report.matchedBannedUsername && (
                                  <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-[10px] font-bold text-rose-700">
                                    <ShieldAlert className="h-3 w-3 shrink-0" />
                                    命中封禁档案：{report.matchedBannedUsername}
                                  </span>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div>
                              <button
                                onClick={() => {
                                  onSelectPost(report.postId);
                                  onNavigate('post-detail');
                                }}
                                className="font-bold text-indigo-600 hover:text-indigo-800 text-left hover:underline block max-w-xs truncate text-xs cursor-pointer"
                                title="点击查看博文详情"
                              >
                                《{report.postTitle}》
                              </button>
                              <span className="text-[10px] text-gray-400 font-mono">博文 ID: {report.postId}</span>
                            </div>
                          )}
                        </td>
                        <td className="py-4 px-5">
                          <div className="flex flex-col items-start gap-1.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                  isUserReport
                                    ? 'bg-purple-50 text-purple-700 border border-purple-200/70'
                                    : 'bg-sky-50 text-sky-700 border border-sky-200/70'
                                }`}
                              >
                                {isUserReport ? '用户举报' : '博文举报'}
                              </span>
                              {isSecondary && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-600 text-white">
                                  二次举报·开小号
                                </span>
                              )}
                            </div>
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-700">
                              {report.reason}
                            </span>
                          </div>
                        </td>
                        <td className="py-4 px-5 text-gray-600 max-w-xs break-words leading-relaxed text-xs space-y-2">
                          <p>{report.details || <span className="text-gray-300 italic">无补充描述</span>}</p>
                          {evidenceUrls.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {evidenceUrls.map((url, idx) => (
                                <button
                                  key={`${report.id}-ev-${idx}`}
                                  type="button"
                                  onClick={() =>
                                    setEvidencePreview({
                                      urls: evidenceUrls,
                                      index: idx,
                                      title: `${report.targetUsername || report.postTitle} 的举报证据截图`,
                                    })
                                  }
                                  className="h-11 w-11 rounded-lg overflow-hidden border border-gray-200 hover:border-indigo-400 transition-colors cursor-pointer shrink-0 bg-gray-50"
                                  title="点击查看大图"
                                >
                                  <img
                                    src={getDisplayImageUrl(url, { width: 120, height: 120, crop: 'fill', quality: 'auto:good' })}
                                    alt={`证据 ${idx + 1}`}
                                    className="w-full h-full object-cover"
                                    referrerPolicy="no-referrer"
                                  />
                                </button>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="py-4 px-5 text-xs text-gray-700 space-y-1">
                          <span className="font-semibold block">{report.reporterName}</span>
                          <span className="text-[10px] text-gray-400 font-mono block">
                            UID: {report.reporterId.substring(0, 8)}...
                          </span>
                          <span className="text-[10px] text-gray-400 font-mono block">
                            {new Date(report.createdAt).toLocaleString()}
                          </span>
                        </td>
                        <td className="py-4 px-5">
                          {report.autoHandled ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 text-white">
                              <ShieldAlert className="h-3 w-3" />
                              自动联动封禁
                            </span>
                          ) : (
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                report.status === 'resolved'
                                  ? 'bg-rose-100 text-rose-800'
                                  : report.status === 'invalid'
                                    ? 'bg-gray-100 text-gray-600'
                                    : 'bg-amber-100 text-amber-800 animate-pulse'
                              }`}
                            >
                              {report.status === 'resolved'
                                ? isUserReport
                                  ? '已封禁处置'
                                  : '已删文警告'
                                : report.status === 'invalid'
                                  ? '已判定无效'
                                  : '待人工核查'}
                            </span>
                          )}
                        </td>
                        <td className="py-4 px-5 text-right">
                          {report.status === 'pending' ? (
                            <div className="flex justify-end gap-2">
                              <button
                                onClick={() => handleDismissReport(report)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-50 border border-gray-200 text-gray-600 hover:bg-gray-100 transition-all font-semibold text-xs shadow-3xs cursor-pointer"
                              >
                                <X className="h-3 w-3" />
                                举报无效
                              </button>
                              {isUserReport ? (
                                <button
                                  onClick={() => handleOpenBanFromReport(report)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700 transition-all font-semibold text-xs shadow-3xs cursor-pointer"
                                >
                                  <ShieldAlert className="h-3 w-3" />
                                  封禁账号
                                </button>
                              ) : (
                                <button
                                  onClick={() => handleResolveAndWarn(report)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700 transition-all font-semibold text-xs shadow-3xs cursor-pointer"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  删除并警告
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-gray-400 text-xs italic max-w-[190px] inline-block text-right">
                              {report.adminNote ||
                                (report.autoHandled
                                  ? '系统已核实同名封禁档案并自动封禁'
                                  : report.status === 'resolved'
                                    ? isUserReport
                                      ? '已封禁违规账号并归档'
                                      : '已下架博文并向作者发出通报警告'
                                    : '已判定为无效举报并归档')}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Reports Cards */}
          <div className="block md:hidden space-y-4 p-4 bg-gray-50/30">
            {filteredReportsList.length === 0 ? (
              <div className="text-center py-12 text-gray-400 italic text-xs bg-white rounded-2xl border border-gray-100">
                {reportSearch || reportFilter !== 'all' ? '未找到符合筛选条件的举报记录' : '暂无任何举报记录'}
              </div>
            ) : (
              filteredReportsList.map((report) => {
                const isUserReport = report.targetType === 'user';
                const isSecondary = report.reportCategory === 'secondary_ban_evasion';
                const evidenceUrls = report.evidenceUrls || [];
                return (
                  <div key={report.id} className="bg-white p-4 rounded-xl border border-gray-100 shadow-sm space-y-3">
                    <div className="flex items-start justify-between gap-2 border-b border-gray-50 pb-2.5">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                              isUserReport
                                ? 'bg-purple-50 text-purple-700'
                                : 'bg-sky-50 text-sky-700'
                            }`}
                          >
                            {isUserReport ? '用户举报' : '博文举报'}
                          </span>
                          {isSecondary && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-600 text-white">
                              二次举报·开小号
                            </span>
                          )}
                        </div>
                        {isUserReport ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (report.targetUserId && onSelectAuthor) {
                                onSelectAuthor(report.targetUserId);
                              }
                            }}
                            className="font-bold text-indigo-600 hover:text-indigo-800 text-xs text-left hover:underline flex items-center gap-1 cursor-pointer"
                          >
                            <span>用户：{report.targetUsername || report.targetUserId}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </button>
                        ) : (
                          <button
                            onClick={() => {
                              onSelectPost(report.postId);
                              onNavigate('post-detail');
                            }}
                            className="font-bold text-indigo-600 hover:text-indigo-800 text-xs text-left hover:underline block truncate cursor-pointer"
                            title="点击查看博文详情"
                          >
                            《{report.postTitle}》
                          </button>
                        )}
                        <p className="text-[10px] text-gray-400">举报人: {report.reporterName}</p>
                      </div>
                      {report.autoHandled ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold shrink-0 bg-rose-600 text-white">
                          自动封禁
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold shrink-0 ${
                            report.status === 'resolved'
                              ? 'bg-rose-100 text-rose-800'
                              : report.status === 'invalid'
                                ? 'bg-gray-100 text-gray-600'
                                : 'bg-amber-100 text-amber-800 animate-pulse'
                          }`}
                        >
                          {report.status === 'resolved'
                            ? isUserReport
                              ? '已封禁'
                              : '已删警告'
                            : report.status === 'invalid'
                              ? '判定无效'
                              : '待核查'}
                        </span>
                      )}
                    </div>

                    <div className="text-xs text-gray-650 space-y-1.5">
                      <p>
                        <span className="font-bold text-gray-800">举报原因：</span>
                        <span className="inline-flex px-1.5 py-0.5 bg-rose-50 text-rose-700 rounded-md text-[10px] font-semibold">
                          {report.reason}
                        </span>
                      </p>
                      {report.matchedBannedUsername && (
                        <p className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1">
                          已命中同名封禁档案：{report.matchedBannedUsername}
                        </p>
                      )}
                      <p>
                        <span className="font-bold text-gray-800">补充描述：</span>
                        {report.details || <span className="text-gray-300 italic">无</span>}
                      </p>
                      {evidenceUrls.length > 0 && (
                        <div className="space-y-1 pt-1">
                          <span className="font-bold text-gray-800 block text-[11px]">截图证据（点击放大）：</span>
                          <div className="flex flex-wrap gap-1.5">
                            {evidenceUrls.map((url, idx) => (
                              <button
                                key={`${report.id}-mob-ev-${idx}`}
                                type="button"
                                onClick={() =>
                                  setEvidencePreview({
                                    urls: evidenceUrls,
                                    index: idx,
                                    title: `${report.targetUsername || report.postTitle} 的举报证据截图`,
                                  })
                                }
                                className="h-12 w-12 rounded-lg overflow-hidden border border-gray-200 cursor-pointer bg-gray-50"
                              >
                                <img
                                  src={getDisplayImageUrl(url, { width: 120, height: 120, crop: 'fill', quality: 'auto:good' })}
                                  alt={`证据 ${idx + 1}`}
                                  className="w-full h-full object-cover"
                                  referrerPolicy="no-referrer"
                                />
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      {report.adminNote && (
                        <p className="text-[11px] text-gray-500 bg-gray-50 rounded-lg px-2.5 py-1">
                          审核备注：{report.adminNote}
                        </p>
                      )}
                      <p className="text-[10px] text-gray-400 font-mono pt-1">
                        提交时间：{new Date(report.createdAt).toLocaleString()}
                      </p>
                    </div>

                    {report.status === 'pending' && (
                      <div className="pt-2.5 border-t border-gray-50 flex gap-2">
                        <button
                          onClick={() => handleDismissReport(report)}
                          className="flex-1 inline-flex justify-center items-center gap-1 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold text-xs shadow-sm cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                          举报无效
                        </button>
                        {isUserReport ? (
                          <button
                            onClick={() => handleOpenBanFromReport(report)}
                            className="flex-1 inline-flex justify-center items-center gap-1 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs shadow-sm cursor-pointer"
                          >
                            <ShieldAlert className="h-3 w-3" />
                            封禁账号
                          </button>
                        ) : (
                          <button
                            onClick={() => handleResolveAndWarn(report)}
                            className="flex-1 inline-flex justify-center items-center gap-1 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs shadow-sm cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                            删除并警告
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Fine-Grained User Ban Configuration Modal */}
      <AnimatePresence>
      {banModalUser && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          id="admin-ban-modal"
          className="fixed inset-0 bg-zinc-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 z-50"
          onClick={() => {
            if (!banSubmitting) {
              setBanModalUser(null);
              setBanModalReport(null);
              setBanFormError(null);
            }
          }}
        >
          <motion.form
            initial={{ opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onSubmit={handleConfirmBanSubmit}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-t-3xl sm:rounded-3xl max-w-lg w-full border border-gray-100 p-5 sm:p-7 shadow-2xl space-y-5 max-h-[90dvh] overflow-y-auto pb-safe"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-2xl bg-rose-50 text-rose-600 shrink-0">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-gray-900 font-display">封禁账号配置</h3>
                  <p className="text-xs text-gray-500 mt-0.5 truncate max-w-[260px]">
                    目标用户：{banModalUser.username}（{banModalUser.email || banModalUser.uid.slice(0, 8)}）
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={banSubmitting}
                onClick={() => {
                  setBanModalUser(null);
                  setBanModalReport(null);
                  setBanFormError(null);
                }}
                className="p-1.5 rounded-xl text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors cursor-pointer disabled:opacity-50"
                aria-label="关闭弹窗"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            {/* Preset & Custom Ban Reason */}
            <div className="space-y-2.5">
              <label className="text-xs font-bold text-gray-700 block">
                违规理由（可快速选择预设并附带补充说明）
              </label>
              <div className="grid grid-cols-2 gap-2">
                {BAN_REASON_PRESETS.map((preset) => {
                  const isSelected = banSelectedPreset === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setBanSelectedPreset(isSelected ? '' : preset);
                        if (banFormError) setBanFormError(null);
                      }}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold text-left border transition-all cursor-pointer flex items-center justify-between gap-1.5 ${
                        isSelected
                          ? 'bg-rose-50 border-rose-300 text-rose-700 shadow-3xs'
                          : 'bg-gray-50/70 border-gray-200 text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      <span className="truncate">{preset}</span>
                      {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-rose-600" />}
                    </button>
                  );
                })}
              </div>

              <textarea
                value={banCustomReason}
                onChange={(e) => {
                  setBanCustomReason(e.target.value);
                  if (banFormError) setBanFormError(null);
                }}
                rows={3}
                placeholder="补充具体违规事实或备注说明（选填；若未勾选上方预设则此项必填）"
                className="w-full rounded-2xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400 resize-none"
              />
            </div>

            {/* Ban Duration Configuration */}
            <div className="space-y-2.5">
              <label className="text-xs font-bold text-gray-700 block">
                封禁时长（同邮箱与账号 UID 同步拦截）
              </label>
              <div className="grid grid-cols-3 gap-2">
                {([
                  { id: '1d', label: '1 天' },
                  { id: '3d', label: '3 天' },
                  { id: '7d', label: '7 天' },
                  { id: '30d', label: '30 天' },
                  { id: 'permanent', label: '永久封禁' },
                  { id: 'custom', label: '自定义天数' },
                ] as const).map((opt) => {
                  const active = banDurationType === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setBanDurationType(opt.id);
                        if (banFormError) setBanFormError(null);
                      }}
                      className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        active
                          ? opt.id === 'permanent'
                            ? 'bg-rose-600 border-rose-600 text-white shadow-sm'
                            : 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                          : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {banDurationType === 'custom' && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    step={1}
                    value={banCustomDays}
                    onChange={(e) => {
                      setBanCustomDays(e.target.value);
                      if (banFormError) setBanFormError(null);
                    }}
                    placeholder="输入天数 (1-3650)"
                    className="w-36 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs font-bold text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
                  />
                  <span className="text-xs text-gray-500 font-medium">天（1 ~ 3650 天整数）</span>
                </div>
              )}

              <div className="rounded-xl bg-amber-50/70 border border-amber-100 px-3 py-2 flex items-center gap-2 text-xs text-amber-800">
                <Clock className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                {banDurationType === 'permanent' ? (
                  <span className="font-semibold">预计解封时间：永久封禁（需管理员手动提前解封）</span>
                ) : computedPreviewBannedUntil ? (
                  <span className="font-semibold">
                    预计自动解封：{formatBannedUntilDateTime(computedPreviewBannedUntil)}
                  </span>
                ) : (
                  <span className="font-semibold text-rose-600">请输入有效的自定义封禁天数</span>
                )}
              </div>
            </div>

            {banFormError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
                {banFormError}
              </div>
            )}

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                disabled={banSubmitting}
                onClick={() => {
                  setBanModalUser(null);
                  setBanModalReport(null);
                  setBanFormError(null);
                }}
                className="flex-1 py-3 px-4 bg-gray-50 hover:bg-gray-100 text-gray-700 font-bold rounded-2xl text-xs transition-colors border border-gray-100 cursor-pointer disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={banSubmitting}
                className="flex-1 py-3 px-4 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-2xl text-xs transition-colors shadow-md shadow-rose-600/15 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {banSubmitting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在执行封禁...
                  </>
                ) : (
                  <>
                    <ShieldAlert className="h-3.5 w-3.5" />
                    确认执行封禁
                  </>
                )}
              </button>
            </div>
          </motion.form>
        </motion.div>
      )}
      </AnimatePresence>

      {/* In-App Reject Reason Modal (replaces window.prompt for Electron/APK/PWA compatibility) */}
      <AnimatePresence>
      {rejectModalApp && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-zinc-950/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 z-50"
          onClick={() => {
            setRejectModalApp(null);
            setRejectReasonError(null);
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full border border-gray-100 p-5 sm:p-7 shadow-2xl space-y-5 pb-safe"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-2xl bg-rose-50 text-rose-600">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-gray-900 font-display">填写拒绝理由</h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    申请人：{rejectModalApp.username}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRejectModalApp(null);
                  setRejectReasonError(null);
                }}
                className="p-1.5 rounded-xl text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors cursor-pointer"
                aria-label="关闭弹窗"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-gray-700 block">
                拒绝原因（将通过系统通知告知申请人）
              </label>
              <textarea
                value={rejectReasonInput}
                onChange={(e) => {
                  setRejectReasonInput(e.target.value);
                  if (rejectReasonError && e.target.value.trim()) {
                    setRejectReasonError(null);
                  }
                }}
                rows={4}
                autoFocus
                placeholder="请输入明确的审核退回原因..."
                className="w-full rounded-2xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 resize-none"
              />
              {rejectReasonError && (
                <p className="text-xs font-semibold text-rose-600">{rejectReasonError}</p>
              )}
            </div>

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  setRejectModalApp(null);
                  setRejectReasonError(null);
                }}
                className="flex-1 py-3 px-4 bg-gray-50 hover:bg-gray-100 text-gray-700 font-bold rounded-2xl text-xs transition-colors border border-gray-100 cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleConfirmRejectReason}
                className="flex-1 py-3 px-4 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-2xl text-xs transition-colors shadow-md shadow-rose-600/10 cursor-pointer"
              >
                下一步确认拒绝
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Dynamic Unified Admin Dialog Overlay */}
      <AnimatePresence>
      {adminDialog.show && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-zinc-950/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 z-50"
          id="admin-unified-dialog"
        >
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full border border-gray-100 p-5 sm:p-8 shadow-2xl space-y-6 pb-safe"
          >
            <div className="flex items-start gap-4">
              <div className={`p-3 rounded-2xl ${
                adminDialog.type === 'confirm_delete' || adminDialog.type === 'error'
                  ? 'bg-rose-50 text-rose-600'
                  : adminDialog.type === 'success' 
                    ? 'bg-emerald-50 text-emerald-600'
                    : adminDialog.type === 'confirm_role'
                      ? 'bg-indigo-50 text-indigo-600'
                      : 'bg-amber-50 text-amber-600'
              }`}>
                {adminDialog.type === 'confirm_delete' && <Trash2 className="h-6 w-6" />}
                {adminDialog.type === 'error' && <ShieldAlert className="h-6 w-6" />}
                {adminDialog.type === 'success' && <Shield className="h-6 w-6 animate-pulse" />}
                {adminDialog.type === 'confirm_role' && <KeyRound className="h-6 w-6" />}
                {adminDialog.type === 'info' && <ShieldAlert className="h-6 w-6" />}
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-bold text-gray-900 font-display">{adminDialog.title}</h3>
                <p className="text-[10px] text-gray-400 uppercase font-mono font-bold tracking-wider">
                  {adminDialog.type.toUpperCase()}
                </p>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-gray-400 whitespace-pre-wrap">
              {adminDialog.message}
            </p>

            <div className="flex gap-3 pt-2">
              {/* Only show 'Cancel' for confirmation dialog types */}
              {(adminDialog.type === 'confirm_role' || adminDialog.type === 'confirm_delete') ? (
                <>
                  <button
                    type="button"
                    disabled={dialogLoading}
                    onClick={() => setAdminDialog({ ...adminDialog, show: false })}
                    className="flex-1 py-3 px-4 bg-gray-50 hover:bg-gray-100 text-gray-700 font-bold rounded-2xl text-xs transition-colors border border-gray-100 flex items-center justify-center cursor-pointer disabled:opacity-50"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={dialogLoading}
                    onClick={async () => {
                      if (adminDialog.onConfirm) {
                        await adminDialog.onConfirm();
                      }
                    }}
                    className={`flex-1 py-3 px-4 font-bold rounded-2xl text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer shadow-md disabled:opacity-50 ${
                      adminDialog.type === 'confirm_delete'
                        ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-rose-600/10'
                        : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-600/10'
                    }`}
                  >
                    {dialogLoading ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        正在执行...
                      </>
                    ) : (
                      <>
                        {adminDialog.type === 'confirm_delete' ? <Trash2 className="h-3.5 w-3.5" /> : <KeyRound className="h-3.5 w-3.5" />}
                        确认执行
                      </>
                    )}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setAdminDialog({ ...adminDialog, show: false });
                    setRefreshTrigger(prev => prev + 1); // Auto reload list state
                  }}
                  className="flex-1 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-2xl text-xs transition-colors shadow-md shadow-indigo-600/10 flex items-center justify-center cursor-pointer"
                >
                  我知道了
                </button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Report Evidence Screenshot Lightbox */}
      <AnimatePresence>
      {evidencePreview && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => setEvidencePreview(null)}
          className="fixed inset-0 z-50 bg-zinc-950/90 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setEvidencePreview(null)}
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer z-20"
            aria-label="关闭证据预览"
          >
            <X className="h-5 w-5" />
          </button>

          {evidencePreview.urls.length > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setEvidencePreview((prev) =>
                    prev
                      ? {
                          ...prev,
                          index: (prev.index - 1 + prev.urls.length) % prev.urls.length,
                        }
                      : null
                  );
                }}
                className="absolute left-3 sm:left-6 p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer z-20"
                aria-label="上一张截图"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setEvidencePreview((prev) =>
                    prev
                      ? {
                          ...prev,
                          index: (prev.index + 1) % prev.urls.length,
                        }
                      : null
                  );
                }}
                className="absolute right-3 sm:right-6 p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer z-20"
                aria-label="下一张截图"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}

          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-3xl max-h-[85dvh] w-full flex flex-col items-center gap-3"
          >
            {evidencePreview.title && (
              <div className="text-xs font-semibold text-white/85 flex items-center gap-2">
                <span>{evidencePreview.title}</span>
                <span className="font-mono text-white/60">
                  ({evidencePreview.index + 1} / {evidencePreview.urls.length})
                </span>
              </div>
            )}
            <img
              src={getDisplayImageUrl(evidencePreview.urls[evidencePreview.index], {
                quality: 'auto:best',
              })}
              alt={`举报截图证据 ${evidencePreview.index + 1}`}
              className="max-h-[75dvh] max-w-full rounded-2xl object-contain shadow-2xl border border-white/10 bg-zinc-900"
              referrerPolicy="no-referrer"
            />
          </div>
        </motion.div>
      )}
      </AnimatePresence>
    </motion.div>
  );
}
