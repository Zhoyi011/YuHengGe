import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import debounce from 'lodash.debounce';
import { supabase } from '../lib/supabase';
import * as supabaseDb from '../lib/supabaseDb';
import { AppUser } from '../types';
import ImageUploader from './ImageUploader';
import { mongoClient, MongoUserDoc } from '../lib/mongoClient';
import { Save, User, Calendar, ShieldCheck, Check, ArrowLeft, Loader2, ExternalLink, Sparkles, Crop, History } from 'lucide-react';
import { CURRENT_APP_VERSION, getGitHubReleasesPageUrl } from '../utils/appUpdater';
import { detectPlatformEnvironment, openDownloadUrl } from '../utils/platform';
import { safeLocalStorage } from '../utils/safeStorage';
import DownloadCenterButton from './DownloadCenterButton';
import { motion, AnimatePresence } from 'motion/react';
import ImageCropper from './ImageCropper';
import { useR18Privacy } from '../utils/r18Privacy';
import { isQuotaPaused, isRateLimitOrTransientError, markQuotaPaused } from '../utils/dataCache';

interface SettingsProps {
  user: AppUser | null;
  onBack: () => void;
  onOpenDownloads?: () => void;
  onOpenChangelog?: () => void;
}

export default function Settings({
  user,
  onBack,
  onOpenDownloads,
  onOpenChangelog,
}: SettingsProps) {
  const [username, setUsername] = useState('');
  const [avatar, setAvatar] = useState('');
  const [filterR18, setFilterR18] = useState(true);
  const [updatePlan, setUpdatePlan] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mongoDoc, setMongoDoc] = useState<MongoUserDoc | null>(null);
  const [resetSuccess, setResetSuccess] = useState(false);
  const [croppingAvatarUrl, setCroppingAvatarUrl] = useState<string | null>(null);
  const { autoBlurR18, setAutoBlurR18 } = useR18Privacy();
  const platformEnv = detectPlatformEnvironment();
  const latestUserRef = useRef<AppUser | null>(user);
  const prevSyncedUserRef = useRef<AppUser | null>(null);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);
  const pendingPatchRef = useRef<{ uid: string; fields: Record<string, unknown> } | null>(null);

  latestUserRef.current = user;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const triggerSavedIndicator = useCallback(() => {
    if (!isMountedRef.current) return;
    setIsSaved(true);
    if (savedTimerRef.current) {
      clearTimeout(savedTimerRef.current);
    }
    savedTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) {
        setIsSaved(false);
      }
    }, 2000);
  }, []);

  // Debounced Supabase update wrapper: merges multiple accumulated switch patches into ONE update call
  const debouncedFlushPendingPatch = useMemo(
    () =>
      debounce(async () => {
        const pending = pendingPatchRef.current;
        pendingPatchRef.current = null;

        if (!pending || !pending.uid || pending.uid.startsWith('mock-') || isQuotaPaused()) {
          return;
        }

        // Guard against account switch / logout race
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session?.user?.id && session.user.id !== pending.uid && latestUserRef.current?.uid !== pending.uid) {
            return;
          }
        } catch {
          // Proceed to check latestUserRef
        }

        const current = latestUserRef.current;
        const filteredPayload: Partial<AppUser> = {};
        for (const [key, val] of Object.entries(pending.fields)) {
          if (current && current.uid === pending.uid) {
            if (key === 'filterR18') {
              if (Boolean(val) !== (current.filterR18 !== false)) {
                filteredPayload.filterR18 = Boolean(val);
              }
            } else if (key === 'autoBlurR18') {
              if (Boolean(val) !== (current.autoBlurR18 !== false)) {
                filteredPayload.autoBlurR18 = Boolean(val);
              }
            } else if ((current as unknown as Record<string, unknown>)[key] !== val) {
              (filteredPayload as Record<string, unknown>)[key] = val;
            }
          } else {
            (filteredPayload as Record<string, unknown>)[key] = val;
          }
        }

        if (Object.keys(filteredPayload).length === 0) {
          return;
        }

        try {
          await supabaseDb.updateUser(pending.uid, filteredPayload);
          triggerSavedIndicator();
        } catch (err: any) {
          if (isRateLimitOrTransientError(err)) {
            markQuotaPaused();
            if (isMountedRef.current) {
              setError('当前云端网络或速率受限，设置已在本地生效，稍后可再同步。');
            }
            return;
          }
          console.error('Failed to debounced-update user settings:', err);
          if (isMountedRef.current) {
            setError('同步开关设置失败，请稍后重试。' + (err?.message || ''));
          }
        }
      }, 800),
    [triggerSavedIndicator]
  );

  const flushPendingIfAuthenticated = useCallback(() => {
    const currentUid = latestUserRef.current?.uid;
    if (pendingPatchRef.current && currentUid && pendingPatchRef.current.uid === currentUid) {
      debouncedFlushPendingPatch.flush();
    } else {
      pendingPatchRef.current = null;
      debouncedFlushPendingPatch.cancel();
    }
  }, [debouncedFlushPendingPatch]);

  // Cancel any pending debounce on account switch / logout to prevent cross-account writes
  useEffect(() => {
    const activeUid = user?.uid;
    if (pendingPatchRef.current && pendingPatchRef.current.uid !== activeUid) {
      pendingPatchRef.current = null;
      debouncedFlushPendingPatch.cancel();
    }
    return () => {
      if (pendingPatchRef.current && pendingPatchRef.current.uid !== latestUserRef.current?.uid) {
        pendingPatchRef.current = null;
        debouncedFlushPendingPatch.cancel();
      }
    };
  }, [user?.uid, debouncedFlushPendingPatch]);

  // Flush pending switch changes on component unmount, tab hide, refresh, or browser close
  useEffect(() => {
    const handleVisibilityOrUnload = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingIfAuthenticated();
      }
    };
    const handlePageHide = () => {
      flushPendingIfAuthenticated();
    };

    document.addEventListener('visibilitychange', handleVisibilityOrUnload);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrUnload);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      flushPendingIfAuthenticated();
      if (savedTimerRef.current) {
        clearTimeout(savedTimerRef.current);
      }
    };
  }, [flushPendingIfAuthenticated]);

  // Pre-fill fields with user data and fetch local mirror state without clobbering unrelated unsaved edits
  useEffect(() => {
    if (!user) return;
    const prev = prevSyncedUserRef.current;
    const isSameUid = prev?.uid === user.uid;

    if (!isSameUid || prev?.username !== user.username) {
      setUsername(user.username || '');
    }
    if (!isSameUid || prev?.avatar !== user.avatar) {
      setAvatar(user.avatar || '');
    }
    if (!isSameUid || (prev?.filterR18 !== false) !== (user.filterR18 !== false)) {
      setFilterR18(user.filterR18 !== false);
    }
    if (!isSameUid || prev?.updatePlan !== user.updatePlan) {
      setUpdatePlan(user.updatePlan || '');
    }
    if ((!isSameUid || prev?.autoBlurR18 !== user.autoBlurR18) && typeof user.autoBlurR18 === 'boolean') {
      setAutoBlurR18(user.autoBlurR18);
    }

    prevSyncedUserRef.current = user;

    if (!isSameUid) {
      const existingMongo = mongoClient.findUserById(user.uid);
      if (existingMongo) {
        setMongoDoc(existingMongo);
      }
    }
  }, [user, setAutoBlurR18]);

  const queueMergedSettingsPatch = useCallback(
    (patch: Record<string, unknown>) => {
      if (!user) return;
      const existing = pendingPatchRef.current;
      if (existing && existing.uid === user.uid) {
        pendingPatchRef.current = {
          uid: user.uid,
          fields: { ...existing.fields, ...patch },
        };
      } else {
        pendingPatchRef.current = {
          uid: user.uid,
          fields: { ...patch },
        };
      }
      debouncedFlushPendingPatch();
    },
    [user, debouncedFlushPendingPatch]
  );

  const handleFilterR18Toggle = useCallback(
    (checked: boolean) => {
      setFilterR18(checked);
      setError(null);
      if (!user) return;

      try {
        const updatedMongo = mongoClient.saveUserSettings(user.uid, {
          username: username.trim() || user.username,
          avatar: avatar.trim() || user.avatar,
          email: user.email,
          role: user.role,
          filterR18: checked,
        });
        setMongoDoc(updatedMongo);
      } catch {
        // Ignore local storage mirror errors
      }

      queueMergedSettingsPatch({ filterR18: checked });
    },
    [user, username, avatar, queueMergedSettingsPatch]
  );

  const handleAutoBlurR18Toggle = useCallback(
    (checked: boolean) => {
      setAutoBlurR18(checked);
      setError(null);
      if (!user) return;
      queueMergedSettingsPatch({ autoBlurR18: checked });
    },
    [user, setAutoBlurR18, queueMergedSettingsPatch]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!username.trim()) {
      setError("显示名/用户名不能为空");
      return;
    }

    // Cancel pending debounce and merge any queued switch changes into one single authoritative update
    const pendingFields =
      pendingPatchRef.current && pendingPatchRef.current.uid === user.uid
        ? pendingPatchRef.current.fields
        : {};
    pendingPatchRef.current = null;
    debouncedFlushPendingPatch.cancel();

    setIsSaving(true);
    setError(null);
    setIsSaved(false);

    try {
      const nextUsername = username.trim();
      const nextAvatar = avatar.trim();
      const nextUpdatePlan = updatePlan.trim();
      const profileChanged =
        nextUsername !== (user.username || '') ||
        nextAvatar !== (user.avatar || '') ||
        filterR18 !== (user.filterR18 !== false) ||
        autoBlurR18 !== (user.autoBlurR18 !== false) ||
        nextUpdatePlan !== (user.updatePlan || '') ||
        Object.keys(pendingFields).length > 0;

      const authorIdentityChanged =
        nextUsername !== (user.username || '') ||
        nextAvatar !== (user.avatar || '');

      // 1. Save synchronously to cloud database only if fields changed
      if (profileChanged && !user.uid.startsWith('mock-')) {
        if (isQuotaPaused()) {
          setError('当前云端网络或速率受限，设置已暂存本地，请稍后再同步。');
        } else {
          const updatePayload: Partial<AppUser> = {
            ...pendingFields,
            username: nextUsername,
            avatar: nextAvatar,
            filterR18: filterR18,
            autoBlurR18: autoBlurR18,
            updatePlan: nextUpdatePlan,
          };

          await supabaseDb.updateUser(user.uid, updatePayload);
        }
      }

      // Cascade update author name and avatar ONLY when username or avatar actually changed
      if (authorIdentityChanged && !user.uid.startsWith('mock-') && !isQuotaPaused()) {
        try {
          await supabaseDb.updatePostsAuthorMeta(user.uid, nextUsername, nextAvatar);
          await supabaseDb.updateSeriesAuthorName(user.uid, nextUsername);
        } catch (postUpdateErr) {
          console.error("Failed to cascade update author details on historical posts:", postUpdateErr);
        }
      }

      // 2. Simultaneously save to client-side mirror
      const updatedMongo = mongoClient.saveUserSettings(user.uid, {
        username: username.trim(),
        avatar: avatar.trim(),
        email: user.email,
        role: user.role,
        filterR18: filterR18
      });
      setMongoDoc(updatedMongo);

      triggerSavedIndicator();
    } catch (err: any) {
      if (isRateLimitOrTransientError(err)) {
        markQuotaPaused();
        setError('当前云端网络或速率受限，设置已暂存本地，请稍后再同步。');
        return;
      }
      console.error("Failed to update profile settings:", err);
      setError("保存设置失败，请重试。" + (err.message || ''));
    } finally {
      setIsSaving(false);
    }
  };

  if (!user) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh]">
        <Loader2 className="h-8 w-8 text-indigo-600 animate-spin" />
        <p className="text-xs text-gray-400 mt-2">正在载入用户配置，请稍候...</p>
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-6"
    >
      <div className="bg-white rounded-2xl sm:rounded-3xl border border-gray-100 p-4 sm:p-8 shadow-sm space-y-6">
        {/* Header Block */}
        <div className="flex items-center gap-3 border-b border-gray-100 pb-4">
          <button
            onClick={() => {
              flushPendingIfAuthenticated();
              onBack();
            }}
            className="p-2 rounded-xl text-gray-400 hover:text-gray-600 hover:bg-gray-50 transition-colors"
            title="返回首页"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <h2 className="font-display font-bold text-gray-900 text-lg">个人资料设置</h2>
            <p className="text-xs text-gray-400 mt-0.5">更改您的显示昵称、设置生日或快速更新头像</p>
          </div>
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 border border-rose-100 p-4 text-xs text-rose-800 font-medium">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Avatar Area */}
          <div className="bg-gray-50/50 p-4 rounded-2xl border border-gray-100/80 flex flex-col sm:flex-row items-center gap-4">
            <div className="relative shrink-0">
              <img
                src={avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80'}
                alt="头像预览"
                className="w-16 h-16 rounded-full object-cover border-2 border-indigo-100 shadow-xs"
                onError={(e) => {
                  (e.target as HTMLImageElement).src = 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80';
                }}
              />
              <span className="absolute -bottom-1 -right-1 bg-indigo-600 text-white rounded-full p-1 border border-white text-[9px] font-bold">
                PRO
              </span>
            </div>
            <div className="text-center sm:text-left space-y-1.5 flex-1">
              <h4 className="text-xs font-bold text-gray-700">头像预览与上传</h4>
              <p className="text-[10px] text-gray-400">支持拖拽、上传 PNG/JPG/WebP/GIF 等多种格式，并在本地自由裁切圆形头像</p>
              {avatar && (
                <button
                  type="button"
                  onClick={() => setCroppingAvatarUrl(avatar)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-200 bg-white hover:border-indigo-300 hover:text-indigo-600 text-[11px] font-semibold text-gray-600 transition-colors cursor-pointer"
                >
                  <Crop className="h-3 w-3" />
                  重新剪裁当前头像
                </button>
              )}
            </div>
          </div>

          {/* Username / Display Name */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-gray-700 flex items-center gap-1.5">
              <User className="h-4 w-4 text-indigo-500" />
              <span>用户名（系统显示名称）</span>
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="请输入您的显示昵称"
              maxLength={24}
              required
              className="block w-full rounded-xl border border-gray-200 py-2.5 px-3.5 text-xs text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 shadow-2xs transition-all"
            />
          </div>

          {/* Author/Owner's Update Plan / Card settings */}
          {(user.role === 'owner' || user.role === 'author') && (
            <div className="space-y-1.5 p-4 rounded-2xl bg-indigo-50/20 border border-indigo-100/50 animate-fade-in text-left">
              <label className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-indigo-650" />
                <span>创作者连载声明 / 个人名录说明</span>
              </label>
              <textarea
                value={updatePlan}
                onChange={(e) => setUpdatePlan(e.target.value)}
                placeholder="例如：每周双更，周三与周六晚八点见！或者输入您想对读者说的简介，会直接展现在您的「精美创作者卡片」与「创作者名录」中。"
                maxLength={120}
                rows={2}
                className="block w-full rounded-xl border border-gray-200 py-2 px-3 text-xs text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 bg-white shadow-2xs transition-all resize-none"
              />
              <span className="block text-[9px] text-indigo-400 font-medium">
                此设置会同步应用到您的精美卡片背景、平台名录、以及全网的创作者展示区。
              </span>
            </div>
          )}

          {/* R18 Content Filtering Toggle */}
          <div className="bg-gray-50/55 p-4 rounded-2xl border border-gray-100/80 flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <h4 className="text-xs font-bold text-gray-700">过滤 R18 敏感内容</h4>
              <p className="text-[10px] text-gray-400 leading-normal">默认开启。关闭后，可在社区中公开搜索及浏览 R18 分级博文。</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer select-none shrink-0">
              <input
                type="checkbox"
                checked={filterR18}
                onChange={(e) => handleFilterR18Toggle(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-gray-200 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
            </label>
          </div>

          {/* R18 Cover Auto-Blur Toggle */}
          <div className="bg-gray-50/55 p-4 rounded-2xl border border-gray-100/80 flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <h4 className="text-xs font-bold text-gray-700">自动模糊 R18 封面与配图</h4>
              <p className="text-[10px] text-gray-400 leading-normal">默认开启。浏览 R18 内容时自动对封面与配图进行模糊遮罩保护，支持单张点按清晰预览或恢复模糊。</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer select-none shrink-0">
              <input
                type="checkbox"
                checked={autoBlurR18}
                onChange={(e) => handleAutoBlurR18Toggle(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-gray-200 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
            </label>
          </div>

          {/* R18 Warnings Reset Choice */}
          <div className="bg-gray-50/55 p-4 rounded-2xl border border-gray-100/80 space-y-2 text-left">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
              <div>
                <h4 className="text-xs font-bold text-gray-700">重置 R18 敏感提示警告</h4>
                <p className="text-[10px] text-gray-400 leading-normal">如果您之前设置了“今天不再提醒”或“不再提醒（永久）”，您可以在此手动清除，重新启用敏感提示。</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  safeLocalStorage.removeItem('r18_warning_dismiss_date');
                  safeLocalStorage.removeItem('r18_warning_dismiss_permanent');
                  setResetSuccess(true);
                  setTimeout(() => setResetSuccess(false), 2000);
                }}
                className={`px-3 py-2 sm:py-1.5 border text-[10px] font-bold rounded-lg transition-colors shadow-2xs cursor-pointer shrink-0 self-start sm:self-auto ${
                  resetSuccess 
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-600' 
                    : 'bg-white border-gray-200 text-gray-600 hover:text-indigo-600 hover:border-indigo-600'
                }`}
              >
                {resetSuccess ? '已重置成功 ✓' : '重置提示选项'}
              </button>
            </div>
          </div>

          {/* Image Upload Widget */}
          <div className="pt-2">
            <ImageUploader
              onUploadSuccess={(url) => setAvatar(url)}
              label="使用本地图片/拖拽快速上传头像（直接同步至云数据库）"
              defaultAspectRatio="1:1"
              cropShape="circle"
              maxOutputDim={512}
              allowUrlInput={true}
            />
          </div>

          {/* Client Version & GitHub Releases */}
          <div className="bg-gray-50/55 p-4 rounded-2xl border border-gray-100/80 space-y-3 text-left">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h4 className="text-xs font-bold text-gray-700 flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                  <span>应用版本与多端客户端</span>
                </h4>
                <p className="text-[11px] text-gray-500 font-mono">
                  当前版本 v{CURRENT_APP_VERSION} · 运行环境：{platformEnv.runtimeLabel}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onOpenChangelog && (
                  <button
                    type="button"
                    onClick={onOpenChangelog}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-indigo-200 bg-indigo-50/60 hover:bg-indigo-100/70 text-indigo-700 text-[11px] font-bold rounded-lg transition-colors cursor-pointer"
                  >
                    <History className="h-3.5 w-3.5" />
                    <span>查看历史更新</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openDownloadUrl(getGitHubReleasesPageUrl())}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-gray-200 bg-white hover:border-indigo-500 hover:text-indigo-600 text-gray-700 text-[11px] font-bold rounded-lg transition-colors cursor-pointer"
                >
                  <span>GitHub Releases</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </button>
                {onOpenDownloads && (
                  <DownloadCenterButton
                    variant="settings"
                    onClick={onOpenDownloads}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Verified tag */}
          <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 flex gap-3">
            <ShieldCheck className="h-5 w-5 text-indigo-600 shrink-0 mt-0.5" />
            <div className="text-[11px] text-slate-600 leading-relaxed">
              <span className="font-bold block text-slate-800 mb-0.5">尊贵的账号级别：</span>
              您当前的账号角色状态被标记为 <span className="font-bold text-indigo-600">{user.role}</span>。在此页面修改的每一项自定义数据均会通过安全加密通道同步保存。
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                flushPendingIfAuthenticated();
                onBack();
              }}
              className="flex-1 py-3 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50 transition-colors cursor-pointer"
            >
              返回
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="flex-1 py-3 rounded-xl bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50 transition-colors text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm shadow-indigo-600/10 cursor-pointer"
            >
              {isSaving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  保存中...
                </>
              ) : isSaved ? (
                <>
                  <Check className="h-4 w-4" />
                  保存成功
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" />
                  保存并同步数据
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      <AnimatePresence>
        {croppingAvatarUrl && (
          <ImageCropper
            imageSrc={croppingAvatarUrl}
            title="剪裁用户头像"
            defaultAspectRatio="1:1"
            cropShape="circle"
            maxOutputDim={512}
            onCropComplete={(cropped) => {
              setAvatar(cropped);
              setCroppingAvatarUrl(null);
            }}
            onCancel={() => setCroppingAvatarUrl(null)}
          />
        )}
      </AnimatePresence>
    </motion.div>
  );
}
