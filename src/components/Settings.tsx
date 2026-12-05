import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import debounce from 'lodash.debounce';
import { supabase } from '../lib/supabase';
import * as supabaseDb from '../lib/supabaseDb';
import { AppUser, AuthorNoteTheme, AuthorTagType } from '../types';
import ImageUploader from './ImageUploader';
import { AuthorNoteCard } from './AuthorNoteCard';
import { mongoClient, MongoUserDoc } from '../lib/mongoClient';
import {
  Save,
  User,
  Calendar,
  ShieldCheck,
  Check,
  ArrowLeft,
  Loader2,
  ExternalLink,
  Sparkles,
  Crop,
  History,
  Lock,
  Eye,
  EyeOff,
  KeyRound,
  AlertCircle,
  CheckCircle2,
  Mail,
  RefreshCw,
  Clock,
  ShieldAlert,
  Feather,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react';
import { CURRENT_APP_VERSION, getGitHubReleasesPageUrl } from '../utils/appUpdater';
import { detectPlatformEnvironment, openDownloadUrl } from '../utils/platform';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import DownloadCenterButton from './DownloadCenterButton';
import { motion, AnimatePresence } from 'motion/react';
import ImageCropper from './ImageCropper';
import IdentityBindingManager from './IdentityBindingManager';
import AuthSecurityRulesNotice from './AuthSecurityRulesNotice';
import OtpCodeInput from './OtpCodeInput';
import PasswordPolicyChecklist from './PasswordPolicyChecklist';
import type { AuthBanNotice } from './Login';
import { useOverlayBackHandler } from '../utils/backNavigation';
import {
  BannedAccountError,
  OTP_POLICY_HINT,
  forceSignOutAndClearLocalSession,
  formatBanDurationRemaining,
  formatBannedUntilDateTime,
  formatSupabaseAuthError,
  getStrongPasswordError,
  isValidEmailFormat,
  isValidOtpCode,
  normalizeEmail,
  requestEmailChange,
  updateAccountPassword,
  verifyEmailChangeOtp,
} from '../lib/authService';
import { useR18Privacy } from '../utils/r18Privacy';
import {
  clearClientDataCache,
  isQuotaPaused,
  isRateLimitOrTransientError,
  markQuotaPaused,
} from '../utils/dataCache';
import {
  DEFAULT_AVATAR_FALLBACK_URL,
  getDisplayImageUrl,
  isDataImageUri,
  uploadImageToCloudinary,
} from '../utils/cloudinary';
import {
  AUTHOR_NOTE_THEMES,
  AUTHOR_SCHEDULE_PRESETS,
  calculateAgeFromBirthday,
  getAuthorTagMeta,
  isMinorFromBirthday,
  normalizeAuthorNoteTheme,
  normalizeAuthorTag,
} from '../utils/ageCompliance';

export type SettingsSectionKey = 'basic' | 'creator' | 'preferences' | 'security' | 'client';

interface SettingsProps {
  user: AppUser | null;
  initialSection?: SettingsSectionKey;
  onBack: () => void;
  onOpenDownloads?: () => void;
  onOpenChangelog?: () => void;
  onAccountDeactivated?: () => void;
  onOpenLegalDoc?: (doc: 'terms' | 'privacy') => void;
}

const CONFIRM_DEACTIVATE_PHRASE = '确认注销';

export default function Settings({
  user,
  initialSection = 'basic',
  onBack,
  onOpenDownloads,
  onOpenChangelog,
  onAccountDeactivated,
  onOpenLegalDoc,
}: SettingsProps) {
  const isCreatorRole = user?.role === 'owner' || user?.role === 'author';
  const [activeSection, setActiveSection] = useState<SettingsSectionKey>(
    initialSection === 'creator' && !isCreatorRole ? 'basic' : initialSection
  );

  useEffect(() => {
    if (initialSection === 'creator' && !isCreatorRole) {
      setActiveSection('basic');
    } else if (initialSection) {
      setActiveSection(initialSection);
    }
  }, [initialSection, isCreatorRole]);

  // Core profile & creator fields
  const [username, setUsername] = useState('');
  const [birthday, setBirthday] = useState('');
  const [avatar, setAvatar] = useState('');
  const [filterR18, setFilterR18] = useState(true);
  const [authorTag, setAuthorTag] = useState<AuthorTagType>('all_ages');
  const [authorNoteTheme, setAuthorNoteTheme] = useState<AuthorNoteTheme>('warm_paper');
  const [authorSchedule, setAuthorSchedule] = useState('');
  const [updatePlan, setUpdatePlan] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [saveToastText, setSaveToastText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, setMongoDoc] = useState<MongoUserDoc | null>(null);
  const [resetSuccess, setResetSuccess] = useState(false);
  const [croppingAvatarUrl, setCroppingAvatarUrl] = useState<string | null>(null);
  const [isUploadingCroppedAvatar, setIsUploadingCroppedAvatar] = useState(false);

  // Security center state: Multi-Identity Binding, Change Password, Rebind Email & Permanent Deactivation
  const [securityTab, setSecurityTab] = useState<'identities' | 'password' | 'email' | 'deactivate'>('identities');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);
  const [touchedNewPassword, setTouchedNewPassword] = useState(false);
  const [touchedConfirmNewPassword, setTouchedConfirmNewPassword] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  const [currentDisplayEmail, setCurrentDisplayEmail] = useState(() => normalizeEmail(user?.email));
  const [emailChangeStep, setEmailChangeStep] = useState<'input' | 'otp'>('input');
  const [newEmailInput, setNewEmailInput] = useState('');
  const [touchedNewEmail, setTouchedNewEmail] = useState(false);
  const [pendingNewEmail, setPendingNewEmail] = useState('');
  const [emailChangeOtp, setEmailChangeOtp] = useState('');
  const [emailCooldown, setEmailCooldown] = useState(0);
  const [emailSaving, setEmailSaving] = useState(false);
  const [emailResending, setEmailResending] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailSuccess, setEmailSuccess] = useState<string | null>(null);
  const [emailBanNotice, setEmailBanNotice] = useState<AuthBanNotice | null>(null);
  const [showEmailBanModal, setShowEmailBanModal] = useState(false);

  // Permanent deactivation modal state
  const [showDeactivateModal, setShowDeactivateModal] = useState(false);
  const [deactivateStep, setDeactivateStep] = useState<1 | 2>(1);
  const [deactivateAck, setDeactivateAck] = useState(false);
  const [deactivatePhraseInput, setDeactivatePhraseInput] = useState('');
  const [deactivateLoading, setDeactivateLoading] = useState(false);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);

  const { autoBlurR18, setAutoBlurR18 } = useR18Privacy();
  const platformEnv = detectPlatformEnvironment();
  const latestUserRef = useRef<AppUser | null>(user);
  const prevSyncedUserRef = useRef<AppUser | null>(null);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);
  const pendingPatchRef = useRef<{ uid: string; fields: Record<string, unknown> } | null>(null);

  latestUserRef.current = user;

  // Age compliance derivation
  const persistedMinorLocked = useMemo(
    () => isMinorFromBirthday(user?.birthday),
    [user?.birthday]
  );
  const formAge = useMemo(() => calculateAgeFromBirthday(birthday), [birthday]);
  const isFormMinor = formAge !== null && formAge < 18;
  const effectiveMinorLock = persistedMinorLocked || isFormMinor;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (emailCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setEmailCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [emailCooldown]);

  useOverlayBackHandler(
    showEmailBanModal && Boolean(emailBanNotice),
    () => setShowEmailBanModal(false),
    { closeOnEscape: true }
  );

  useOverlayBackHandler(
    showDeactivateModal && !deactivateLoading,
    () => setShowDeactivateModal(false),
    { closeOnEscape: true }
  );

  const triggerSavedIndicator = useCallback((customText = '已保存并同步至云端') => {
    if (!isMountedRef.current) return;
    setIsSaved(true);
    setSaveToastText(customText);
    if (savedTimerRef.current) {
      clearTimeout(savedTimerRef.current);
    }
    savedTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) {
        setIsSaved(false);
        setSaveToastText(null);
      }
    }, 2600);
  }, []);

  // Debounced Supabase update wrapper for instant toggle switches
  const debouncedFlushPendingPatch = useMemo(
    () =>
      debounce(async () => {
        const pending = pendingPatchRef.current;
        pendingPatchRef.current = null;

        if (!pending || !pending.uid || pending.uid.startsWith('mock-') || isQuotaPaused()) {
          return;
        }

        try {
          const {
            data: { session },
          } = await supabase.auth.getSession();
          if (
            session?.user?.id &&
            session.user.id !== pending.uid &&
            latestUserRef.current?.uid !== pending.uid
          ) {
            return;
          }
        } catch {
          // Proceed to check latestUserRef
        }

        const current = latestUserRef.current;
        const minorActive = isMinorFromBirthday(current?.birthday);
        const filteredPayload: Partial<AppUser> = {};
        for (const [key, val] of Object.entries(pending.fields)) {
          if (minorActive && (key === 'filterR18' || key === 'autoBlurR18')) {
            (filteredPayload as Record<string, unknown>)[key] = true;
            continue;
          }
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
          triggerSavedIndicator('阅读偏好已自动同步');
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

  // Sync incoming user state without clobbering unsaved edits
  useEffect(() => {
    if (!user) return;
    const prev = prevSyncedUserRef.current;
    const isSameUid = prev?.uid === user.uid;

    if (!isSameUid || prev?.username !== user.username) {
      setUsername(user.username || '');
    }
    if (!isSameUid || prev?.birthday !== user.birthday) {
      setBirthday(user.birthday || '');
    }
    if (!isSameUid || prev?.avatar !== user.avatar) {
      setAvatar(user.avatar || '');
    }

    const minorLocked = isMinorFromBirthday(user.birthday);
    if (minorLocked) {
      setFilterR18(true);
      setAutoBlurR18(true);
    } else {
      if (!isSameUid || (prev?.filterR18 !== false) !== (user.filterR18 !== false)) {
        setFilterR18(user.filterR18 !== false);
      }
      if (
        (!isSameUid || prev?.autoBlurR18 !== user.autoBlurR18) &&
        typeof user.autoBlurR18 === 'boolean'
      ) {
        setAutoBlurR18(user.autoBlurR18);
      }
    }

    if (!isSameUid || prev?.authorTag !== user.authorTag) {
      setAuthorTag(normalizeAuthorTag(user.authorTag));
    }
    if (!isSameUid || prev?.authorNoteTheme !== user.authorNoteTheme) {
      setAuthorNoteTheme(normalizeAuthorNoteTheme(user.authorNoteTheme));
    }
    if (!isSameUid || prev?.authorSchedule !== user.authorSchedule) {
      setAuthorSchedule(user.authorSchedule || '');
    }
    if (!isSameUid || prev?.updatePlan !== user.updatePlan) {
      setUpdatePlan(user.updatePlan || '');
    }
    if (!isSameUid || prev?.email !== user.email) {
      setCurrentDisplayEmail(normalizeEmail(user.email));
    }

    prevSyncedUserRef.current = user;

    if (!isSameUid) {
      const existingMongo = mongoClient.findUserById(user.uid);
      if (existingMongo) {
        setMongoDoc(existingMongo);
      }
    }
  }, [user, setAutoBlurR18]);

  // Enforce immediate R18 lock whenever birthday in form resolves < 18
  useEffect(() => {
    if (effectiveMinorLock) {
      if (!filterR18) setFilterR18(true);
      if (!autoBlurR18) setAutoBlurR18(true);
    }
  }, [effectiveMinorLock, filterR18, autoBlurR18, setAutoBlurR18]);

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
      if (effectiveMinorLock) {
        setFilterR18(true);
        setAutoBlurR18(true);
        return;
      }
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
    [effectiveMinorLock, user, username, avatar, queueMergedSettingsPatch, setAutoBlurR18]
  );

  const handleAutoBlurR18Toggle = useCallback(
    (checked: boolean) => {
      if (effectiveMinorLock) {
        setAutoBlurR18(true);
        return;
      }
      setAutoBlurR18(checked);
      setError(null);
      if (!user) return;
      queueMergedSettingsPatch({ autoBlurR18: checked });
    },
    [effectiveMinorLock, user, setAutoBlurR18, queueMergedSettingsPatch]
  );

  const handleBirthdayChange = (nextDate: string) => {
    if (persistedMinorLocked) return;
    setBirthday(nextDate);
    setError(null);
    if (isMinorFromBirthday(nextDate)) {
      setFilterR18(true);
      setAutoBlurR18(true);
    }
  };

  // Detect unsaved changes per section for intuitive UX feedback
  const basicDirty = useMemo(() => {
    if (!user) return false;
    return (
      username.trim() !== (user.username || '') ||
      birthday.trim() !== (user.birthday || '') ||
      avatar.trim() !== (user.avatar || '')
    );
  }, [user, username, birthday, avatar]);

  const creatorDirty = useMemo(() => {
    if (!user || !isCreatorRole) return false;
    return (
      authorTag !== normalizeAuthorTag(user.authorTag) ||
      authorNoteTheme !== normalizeAuthorNoteTheme(user.authorNoteTheme) ||
      authorSchedule.trim() !== (user.authorSchedule || '') ||
      updatePlan.trim() !== (user.updatePlan || '')
    );
  }, [user, isCreatorRole, authorTag, authorNoteTheme, authorSchedule, updatePlan]);

  const preferencesDirty = useMemo(() => {
    if (!user) return false;
    const expectedFilter = persistedMinorLocked ? true : user.filterR18 !== false;
    const expectedBlur = persistedMinorLocked ? true : user.autoBlurR18 !== false;
    return filterR18 !== expectedFilter || autoBlurR18 !== expectedBlur;
  }, [user, persistedMinorLocked, filterR18, autoBlurR18]);

  const hasUnsavedChanges = basicDirty || creatorDirty || preferencesDirty;

  const handleResetUnsavedChanges = () => {
    if (!user) return;
    pendingPatchRef.current = null;
    debouncedFlushPendingPatch.cancel();
    setUsername(user.username || '');
    setBirthday(user.birthday || '');
    setAvatar(user.avatar || '');
    setFilterR18(persistedMinorLocked ? true : user.filterR18 !== false);
    setAutoBlurR18(persistedMinorLocked ? true : user.autoBlurR18 !== false);
    setAuthorTag(normalizeAuthorTag(user.authorTag));
    setAuthorNoteTheme(normalizeAuthorNoteTheme(user.authorNoteTheme));
    setAuthorSchedule(user.authorSchedule || '');
    setUpdatePlan(user.updatePlan || '');
    setError(null);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!user || isSaving) return;

    if (!username.trim()) {
      setError('显示昵称不能为空');
      setActiveSection('basic');
      return;
    }
    if (isDataImageUri(avatar)) {
      setError('头像必须为有效的云端图片链接，不支持保存 Base64 编码，请重新上传头像');
      setActiveSection('basic');
      return;
    }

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
      const nextBirthday = persistedMinorLocked ? user.birthday || '' : birthday.trim();
      const nextAvatar = avatar.trim();
      const nextUpdatePlan = updatePlan.trim();
      const nextSchedule = authorSchedule.trim();
      const enforcedMinor = isMinorFromBirthday(nextBirthday);
      const finalFilterR18 = enforcedMinor ? true : filterR18;
      const finalAutoBlurR18 = enforcedMinor ? true : autoBlurR18;

      const profileChanged =
        hasUnsavedChanges || Object.keys(pendingFields).length > 0;

      const authorIdentityChanged =
        nextUsername !== (user.username || '') ||
        nextAvatar !== (user.avatar || '');

      if (profileChanged && !user.uid.startsWith('mock-')) {
        if (isQuotaPaused()) {
          setError('当前云端网络或速率受限，设置已暂存本地，请稍后再同步。');
        } else {
          const updatePayload: Partial<AppUser> = {
            ...pendingFields,
            username: nextUsername,
            birthday: nextBirthday,
            avatar: nextAvatar,
            filterR18: finalFilterR18,
            autoBlurR18: finalAutoBlurR18,
            ...(isCreatorRole
              ? {
                  authorTag,
                  authorNoteTheme,
                  authorSchedule: nextSchedule,
                  updatePlan: nextUpdatePlan,
                }
              : {}),
          };

          await supabaseDb.updateUser(user.uid, updatePayload);
        }
      }

      if (authorIdentityChanged && !user.uid.startsWith('mock-') && !isQuotaPaused()) {
        try {
          await supabaseDb.updatePostsAuthorMeta(user.uid, nextUsername, nextAvatar);
          await supabaseDb.updateSeriesAuthorName(user.uid, nextUsername);
        } catch (postUpdateErr) {
          console.error('Failed to cascade update author details on historical posts:', postUpdateErr);
        }
      }

      const updatedMongo = mongoClient.saveUserSettings(user.uid, {
        username: nextUsername,
        birthday: nextBirthday,
        avatar: nextAvatar,
        email: user.email,
        role: user.role,
        filterR18: finalFilterR18,
      });
      setMongoDoc(updatedMongo);

      if (enforcedMinor) {
        setFilterR18(true);
        setAutoBlurR18(true);
      }

      triggerSavedIndicator('已保存并同步全部资料');
    } catch (err: any) {
      if (isRateLimitOrTransientError(err)) {
        markQuotaPaused();
        setError('当前云端网络或速率受限，设置已暂存本地，请稍后再同步。');
        return;
      }
      console.error('Failed to update profile settings:', err);
      setError('保存设置失败，请重试：' + (err?.message || ''));
    } finally {
      if (isMountedRef.current) {
        setIsSaving(false);
      }
    }
  };

  // Password Update Handlers
  const newPasswordFieldError = useMemo(() => {
    if (!touchedNewPassword) return null;
    return getStrongPasswordError(newPassword);
  }, [touchedNewPassword, newPassword]);

  const confirmNewPasswordFieldError = useMemo(() => {
    if (!touchedConfirmNewPassword) return null;
    if (!confirmNewPassword) return '请再次输入新密码以确认';
    if (confirmNewPassword !== newPassword) return '两次输入的新密码不一致';
    return null;
  }, [touchedConfirmNewPassword, confirmNewPassword, newPassword]);

  const handlePasswordUpdateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || passwordSaving) return;

    setTouchedNewPassword(true);
    setTouchedConfirmNewPassword(true);
    setPasswordError(null);
    setPasswordSuccess(null);

    const strongErr = getStrongPasswordError(newPassword);
    if (strongErr) {
      setPasswordError(strongErr);
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('两次输入的新密码不一致，请重新核对');
      return;
    }

    setPasswordSaving(true);
    try {
      await updateAccountPassword(newPassword);
      if (!isMountedRef.current) return;
      setNewPassword('');
      setConfirmNewPassword('');
      setShowNewPassword(false);
      setShowConfirmNewPassword(false);
      setTouchedNewPassword(false);
      setTouchedConfirmNewPassword(false);
      setPasswordSuccess('登录密码已更新，下次可直接使用邮箱与新密码登录');
    } catch (err) {
      if (!isMountedRef.current) return;
      setPasswordError(formatSupabaseAuthError(err, 'change_password'));
    } finally {
      if (isMountedRef.current) {
        setPasswordSaving(false);
      }
    }
  };

  // Email Change Handlers
  const normalizedNewEmail = useMemo(() => normalizeEmail(newEmailInput), [newEmailInput]);

  const newEmailFieldError = useMemo(() => {
    if (!touchedNewEmail) return null;
    if (!normalizedNewEmail) return '请输入需要绑定或更换的新电子邮箱';
    if (!isValidEmailFormat(normalizedNewEmail)) return '请输入有效的电子邮箱格式';
    if (currentDisplayEmail && normalizedNewEmail === currentDisplayEmail) {
      return '新邮箱不能与当前绑定邮箱相同';
    }
    return null;
  }, [touchedNewEmail, normalizedNewEmail, currentDisplayEmail]);

  const clearEmailFeedback = useCallback(() => {
    setEmailError(null);
    setEmailSuccess(null);
    setEmailBanNotice(null);
    setShowEmailBanModal(false);
  }, []);

  const triggerEmailBanNotice = useCallback(
    (err: BannedAccountError, fallbackEmail: string) => {
      const notice: AuthBanNotice = {
        message: err.message,
        reason: err.reason || undefined,
        bannedUntil: err.bannedUntil ?? null,
        email: err.email || fallbackEmail,
      };
      setEmailBanNotice(notice);
      setEmailError(err.message);
      setEmailSuccess(null);
      setShowEmailBanModal(true);
    },
    []
  );

  const handleRequestEmailChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || emailSaving || emailResending) return;

    setTouchedNewEmail(true);
    clearEmailFeedback();

    if (!normalizedNewEmail || !isValidEmailFormat(normalizedNewEmail)) {
      setEmailError('请输入正确的电子邮箱格式');
      return;
    }
    if (currentDisplayEmail && normalizedNewEmail === currentDisplayEmail) {
      setEmailError('新邮箱不能与当前绑定邮箱相同，请重新输入');
      return;
    }

    setEmailSaving(true);
    try {
      const sentEmail = await requestEmailChange({
        newEmail: normalizedNewEmail,
        currentEmail: currentDisplayEmail,
        currentProfileUid: user.uid,
      });
      if (!isMountedRef.current) return;
      setPendingNewEmail(sentEmail);
      setEmailChangeOtp('');
      setEmailChangeStep('otp');
      setEmailCooldown(60);
      setEmailSuccess(
        `6 位换绑验证码已发送至 ${sentEmail}（有效期 10 分钟），请输入验证码完成换绑`
      );
    } catch (err) {
      if (!isMountedRef.current) return;
      if (err instanceof BannedAccountError) {
        triggerEmailBanNotice(err, normalizedNewEmail);
      } else {
        setEmailError(formatSupabaseAuthError(err, 'change_email'));
      }
    } finally {
      if (isMountedRef.current) {
        setEmailSaving(false);
      }
    }
  };

  const handleResendEmailChangeOtp = async () => {
    if (!user || emailSaving || emailResending || emailCooldown > 0) return;
    const targetEmail = pendingNewEmail || normalizedNewEmail;
    clearEmailFeedback();
    setEmailResending(true);
    try {
      const sentEmail = await requestEmailChange({
        newEmail: targetEmail,
        currentEmail: currentDisplayEmail,
        currentProfileUid: user.uid,
      });
      if (!isMountedRef.current) return;
      setEmailCooldown(60);
      setEmailSuccess(`新的 6 位换绑验证码已重新发送至 ${sentEmail}（有效期 10 分钟）`);
    } catch (err) {
      if (!isMountedRef.current) return;
      if (err instanceof BannedAccountError) {
        triggerEmailBanNotice(err, targetEmail);
      } else {
        setEmailError(formatSupabaseAuthError(err, 'change_email'));
      }
    } finally {
      if (isMountedRef.current) {
        setEmailResending(false);
      }
    }
  };

  const handleVerifyEmailChangeOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || emailSaving || emailResending) return;

    const targetEmail = pendingNewEmail || normalizedNewEmail;
    clearEmailFeedback();

    if (!isValidOtpCode(emailChangeOtp)) {
      setEmailError('请输入完整的 6 位数字验证码');
      return;
    }

    setEmailSaving(true);
    try {
      const res = await verifyEmailChangeOtp({
        newEmail: targetEmail,
        token: emailChangeOtp,
        currentProfileUid: user.uid,
      });

      if (res.completed && !user.uid.startsWith('mock-') && !isQuotaPaused()) {
        try {
          await supabaseDb.updateUser(user.uid, { email: res.email });
        } catch (syncErr) {
          console.warn('Failed to sync updated email to profile table:', syncErr);
        }
        try {
          const updatedMongo = mongoClient.saveUserSettings(user.uid, {
            username: username.trim() || user.username,
            avatar: avatar.trim() || user.avatar,
            email: res.email,
            role: user.role,
            filterR18,
          });
          if (isMountedRef.current) {
            setMongoDoc(updatedMongo);
          }
        } catch {
          // Ignore local mirror errors
        }
      }

      if (!isMountedRef.current) return;

      if (res.completed) {
        setCurrentDisplayEmail(res.email);
        setNewEmailInput('');
        setPendingNewEmail('');
        setEmailChangeOtp('');
        setTouchedNewEmail(false);
        setEmailChangeStep('input');
        setEmailCooldown(0);
        setEmailSuccess(`绑定邮箱已成功更换为 ${res.email}，后续请使用新邮箱接收验证码与登录`);
      } else if (res.pendingOldEmailConfirmation) {
        setEmailChangeOtp('');
        setEmailSuccess(
          '新邮箱验证码已核验！由于系统开启了双邮箱安全保护，请同时查收原邮箱确认邮件完成最终换绑'
        );
      } else {
        setEmailChangeOtp('');
        setEmailSuccess('换绑邮箱验证已提交，请刷新或查收确认邮件以完成同步');
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      if (err instanceof BannedAccountError) {
        triggerEmailBanNotice(err, targetEmail);
      } else {
        setEmailError(formatSupabaseAuthError(err, 'email_change_otp'));
      }
    } finally {
      if (isMountedRef.current) {
        setEmailSaving(false);
      }
    }
  };

  // Account Deactivation (Permanent Deletion) Handler
  const openDeactivateFlow = () => {
    setDeactivateStep(1);
    setDeactivateAck(false);
    setDeactivatePhraseInput('');
    setDeactivateError(null);
    setShowDeactivateModal(true);
  };

  const handleConfirmDeactivateAccount = async () => {
    if (!user || deactivateLoading) return;
    if (!deactivateAck || deactivatePhraseInput.trim() !== CONFIRM_DEACTIVATE_PHRASE) {
      setDeactivateError(`请勾选确认并准确输入「${CONFIRM_DEACTIVATE_PHRASE}」`);
      return;
    }

    setDeactivateLoading(true);
    setDeactivateError(null);

    try {
      pendingPatchRef.current = null;
      debouncedFlushPendingPatch.cancel();

      if (!user.uid.startsWith('mock-')) {
        await supabaseDb.deactivateCurrentAccount(user.uid);
      }

      await forceSignOutAndClearLocalSession();
      clearClientDataCache();
      try {
        safeLocalStorage.clear();
        safeSessionStorage.clear();
      } catch {
        // ignore sandbox restrictions
      }
      try {
        if (window.indexedDB && typeof window.indexedDB.databases === 'function') {
          const dbs = await window.indexedDB.databases();
          for (const dbInfo of dbs) {
            if (dbInfo.name) {
              window.indexedDB.deleteDatabase(dbInfo.name);
            }
          }
        }
      } catch {
        // ignore indexeddb cleanup failures
      }

      if (isMountedRef.current) {
        setShowDeactivateModal(false);
      }

      if (onAccountDeactivated) {
        onAccountDeactivated();
      } else {
        window.location.reload();
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        setDeactivateError(err?.message || '账号注销处理失败，请稍后重试');
      }
    } finally {
      if (isMountedRef.current) {
        setDeactivateLoading(false);
      }
    }
  };

  if (!user) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh]">
        <Loader2 className="h-8 w-8 text-indigo-600 animate-spin" />
        <p className="text-xs text-stone-400 mt-2">正在载入用户配置，请稍候...</p>
      </div>
    );
  }

  const navSections: Array<{
    key: SettingsSectionKey;
    label: string;
    shortLabel: string;
    icon: React.ReactNode;
    dirty?: boolean;
  }> = [
    {
      key: 'basic',
      label: '基本资料与头像',
      shortLabel: '基本资料',
      icon: <User className="h-4 w-4" />,
      dirty: basicDirty,
    },
    ...(isCreatorRole
      ? [
          {
            key: 'creator' as const,
            label: '创作者名片与寄语',
            shortLabel: '作者的话',
            icon: <Feather className="h-4 w-4" />,
            dirty: creatorDirty,
          },
        ]
      : []),
    {
      key: 'preferences',
      label: '阅读偏好与保护',
      shortLabel: '阅读保护',
      icon: <SlidersHorizontal className="h-4 w-4" />,
      dirty: preferencesDirty,
    },
    {
      key: 'security',
      label: '账号安全与身份绑定',
      shortLabel: '安全绑定',
      icon: <KeyRound className="h-4 w-4" />,
    },
    {
      key: 'client',
      label: '应用版本与客户端',
      shortLabel: '多端版本',
      icon: <Smartphone className="h-4 w-4" />,
    },
  ];

  const showProfileSaveBar =
    activeSection === 'basic' ||
    activeSection === 'creator' ||
    activeSection === 'preferences';

  const roleLabel =
    user.role === 'owner' ? '站长' : user.role === 'author' ? '签约创作者' : '读者';
  const authorTagMeta = getAuthorTagMeta(authorTag);

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-5xl mx-auto px-3 sm:px-6 py-4 sm:py-8 pb-24 sm:pb-12 overflow-x-hidden"
    >
      {/* Top Editorial Summary Header */}
      <div className="bg-[#fdfaf6] rounded-2xl sm:rounded-3xl border border-[#ebe1d4] p-4 sm:p-6 shadow-xs mb-5 sm:mb-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <button
              type="button"
              onClick={() => {
                flushPendingIfAuthenticated();
                onBack();
              }}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-stone-500 hover:text-stone-800 hover:bg-[#f3ece2] transition-colors cursor-pointer shrink-0"
              title="返回上一页"
              aria-label="返回上一页"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>

            <div className="relative shrink-0">
              <img
                src={getDisplayImageUrl(avatar || user.avatar, {
                  fallback: DEFAULT_AVATAR_FALLBACK_URL,
                  width: 120,
                  height: 120,
                  crop: 'fill',
                  quality: 'auto:good',
                })}
                alt={username || user.username}
                className="w-12 h-12 sm:w-14 sm:h-14 rounded-full object-cover border-2 border-[#e6dccf] shadow-2xs"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  (e.target as HTMLImageElement).src = DEFAULT_AVATAR_FALLBACK_URL;
                }}
              />
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-serif font-bold text-stone-900 text-lg sm:text-xl truncate">
                  个人资料设置
                </h1>
                <span className="text-xs text-stone-400">·</span>
                <span className="text-xs font-medium text-stone-600 truncate">
                  {roleLabel}
                </span>
                {isCreatorRole && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium ${authorTagMeta.badgeClass}`}
                  >
                    {authorTagMeta.label}
                  </span>
                )}
              </div>
              <p className="text-xs text-stone-500 mt-1 truncate">
                {username || user.username}
                {currentDisplayEmail ? ` · ${currentDisplayEmail}` : ''}
                {effectiveMinorLock ? ' · 未成年人内容保护生效中' : ''}
              </p>
            </div>
          </div>

          <AnimatePresence mode="wait">
            {saveToastText ? (
              <motion.div
                key="saved-status-pill"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.18 }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-800 text-xs font-semibold shrink-0"
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>{saveToastText}</span>
              </motion.div>
            ) : hasUnsavedChanges ? (
              <motion.div
                key="dirty-status-pill"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.18 }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200/80 text-amber-900 text-xs font-semibold shrink-0"
              >
                <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
                <span>有未保存的资料变更</span>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </div>

      {/* Mobile & Tablet Horizontal Segmented Tab Bar */}
      <div className="lg:hidden mb-4 -mx-1 px-1 overflow-x-auto no-scrollbar">
        <div className="inline-flex min-w-full gap-1.5 p-1.5 rounded-2xl bg-[#f5efe6] border border-[#e8dfd2]">
          {navSections.map((sec) => {
            const active = activeSection === sec.key;
            return (
              <button
                key={sec.key}
                type="button"
                onClick={() => setActiveSection(sec.key)}
                className={`relative z-10 min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 flex-1 ${
                  active ? 'text-stone-900' : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="settings-mobile-nav-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-xl bg-[#fdfaf6] border border-[#e6dccf] shadow-2xs -z-10"
                  />
                )}
                {sec.icon}
                <span>{sec.shortLabel}</span>
                {sec.dirty && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
                    aria-label="未保存更改"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Responsive Layout: Left Sidebar (Desktop) + Main Editor Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-6 items-start">
        {/* Desktop Sticky Navigation Rail */}
        <aside className="hidden lg:flex flex-col gap-1.5 sticky top-24 bg-[#fdfaf6] rounded-3xl border border-[#ebe1d4] p-3 shadow-xs">
          {navSections.map((sec) => {
            const active = activeSection === sec.key;
            return (
              <button
                key={sec.key}
                type="button"
                onClick={() => setActiveSection(sec.key)}
                className={`relative min-h-[44px] w-full px-3.5 py-2.5 rounded-2xl text-left text-xs font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  active
                    ? 'text-stone-900'
                    : 'text-stone-600 hover:text-stone-900 hover:bg-[#f6f0e6]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="settings-desktop-nav-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-2xl bg-white border border-[#e6dccf] shadow-2xs -z-0"
                  />
                )}
                <span className="relative z-10 flex items-center gap-2.5 min-w-0">
                  <span className={active ? 'text-indigo-700' : 'text-stone-400'}>
                    {sec.icon}
                  </span>
                  <span className="truncate">{sec.label}</span>
                </span>
                {sec.dirty && (
                  <span
                    className="relative z-10 w-2 h-2 rounded-full bg-amber-500 shrink-0"
                    title="存在未保存修改"
                  />
                )}
              </button>
            );
          })}

          <div className="mt-3 pt-3 border-t border-[#efe7dc] px-2 space-y-1.5 text-[11px] text-stone-500">
            <div className="flex items-center justify-between">
              <span>当前身份</span>
              <span className="font-semibold text-stone-700">{roleLabel}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>应用版本</span>
              <span className="font-mono text-stone-700">v{CURRENT_APP_VERSION}</span>
            </div>
          </div>
        </aside>

        {/* Active Section Container */}
        <div className="space-y-4 min-w-0">
          <AnimatePresence initial={false}>
            {error && (
              <motion.div
                key="settings-global-error"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.16 }}
                className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-800 font-medium flex items-start gap-2.5"
              >
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence mode="wait" initial={false}>
            {/* SECTION 1: BASIC PROFILE & AVATAR */}
            {activeSection === 'basic' && (
              <motion.form
                key="section-basic"
                onSubmit={handleSubmit}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="bg-white rounded-2xl sm:rounded-3xl border border-[#ebe1d4] p-4 sm:p-7 shadow-xs space-y-6"
              >
                <div className="border-b border-stone-100 pb-4">
                  <h2 className="font-serif font-bold text-stone-900 text-base sm:text-lg">
                    基本资料与头像
                  </h2>
                  <p className="text-xs text-stone-500 mt-1">
                    修改显示昵称、出生日期与云端头像，保存后将同步更新全站展示名片
                  </p>
                </div>

                {/* Avatar Card */}
                <div className="bg-[#faf6f0] p-4 sm:p-5 rounded-2xl border border-[#ebe1d4] flex flex-col sm:flex-row items-center gap-4">
                  <div className="relative shrink-0">
                    <img
                      src={getDisplayImageUrl(avatar, {
                        fallback: DEFAULT_AVATAR_FALLBACK_URL,
                        width: 160,
                        height: 160,
                        crop: 'fill',
                        quality: 'auto:good',
                      })}
                      alt="头像预览"
                      className="w-20 h-20 rounded-full object-cover border-2 border-[#e0d3c2] shadow-xs"
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        (e.target as HTMLImageElement).src = DEFAULT_AVATAR_FALLBACK_URL;
                      }}
                    />
                    {isUploadingCroppedAvatar && (
                      <div className="absolute inset-0 rounded-full bg-white/85 flex items-center justify-center">
                        <Loader2 className="h-5 w-5 text-indigo-600 animate-spin" />
                      </div>
                    )}
                  </div>
                  <div className="text-center sm:text-left space-y-2 flex-1 min-w-0">
                    <h4 className="text-xs font-bold text-stone-800">头像预览与裁剪</h4>
                    <p className="text-[11px] text-stone-500 leading-relaxed">
                      支持 PNG / JPG / WebP / GIF 格式，上传或裁剪后将自动托管至云端图床
                    </p>
                    {avatar && (
                      <button
                        type="button"
                        disabled={isUploadingCroppedAvatar}
                        onClick={() => setCroppingAvatarUrl(avatar)}
                        className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-stone-200 bg-white hover:border-indigo-300 hover:text-indigo-700 text-xs font-semibold text-stone-700 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Crop className="h-3.5 w-3.5" />
                        <span>
                          {isUploadingCroppedAvatar ? '正在上传裁剪头像...' : '重新剪裁当前头像'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Form Grid: Username + Birthday */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="settings-username-input"
                      className="text-xs font-bold text-stone-700 flex items-center gap-1.5"
                    >
                      <User className="h-4 w-4 text-indigo-600" />
                      <span>显示昵称</span>
                    </label>
                    <input
                      id="settings-username-input"
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="请输入您的社区显示昵称"
                      maxLength={24}
                      required
                      className="min-h-[44px] block w-full rounded-xl border border-stone-200 bg-[#fdfaf6]/50 py-2.5 px-3.5 text-sm text-stone-900 placeholder-stone-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 transition-all"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="settings-birthday-input"
                      className="text-xs font-bold text-stone-700 flex items-center justify-between gap-2"
                    >
                      <span className="flex items-center gap-1.5">
                        <Calendar className="h-4 w-4 text-indigo-600" />
                        <span>出生日期</span>
                      </span>
                      {formAge !== null && (
                        <span
                          className={`text-[11px] font-semibold ${
                            formAge < 18 ? 'text-amber-700' : 'text-stone-500'
                          }`}
                        >
                          {formAge} 周岁
                        </span>
                      )}
                    </label>
                    <div className="relative">
                      <input
                        id="settings-birthday-input"
                        type="date"
                        value={birthday}
                        disabled={persistedMinorLocked}
                        onChange={(e) => handleBirthdayChange(e.target.value)}
                        max={new Date().toISOString().slice(0, 10)}
                        className="min-h-[44px] block w-full rounded-xl border border-stone-200 bg-[#fdfaf6]/50 py-2.5 px-3.5 text-sm text-stone-900 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 transition-all disabled:bg-stone-100 disabled:text-stone-500 disabled:cursor-not-allowed"
                      />
                    </div>
                    {persistedMinorLocked ? (
                      <p className="text-[11px] text-amber-700 flex items-center gap-1 leading-relaxed">
                        <Lock className="h-3.5 w-3.5 shrink-0" />
                        <span>未满 18 周岁出生日期已锁定，受未成年人内容保护机制约束。</span>
                      </p>
                    ) : isFormMinor ? (
                      <p className="text-[11px] text-amber-700 leading-relaxed">
                        检测到当前出生日期未满 18 周岁：已强制开启 R18 过滤与模糊保护，保存后出生日期将锁定。
                      </p>
                    ) : (
                      <p className="text-[11px] text-stone-400">
                        用于阅读年龄合规核验；未满 18 周岁将自动开启并锁定青少年安全保护。
                      </p>
                    )}
                  </div>
                </div>

                {/* Avatar Uploader */}
                <div className="pt-1">
                  <ImageUploader
                    onUploadSuccess={(url) => {
                      setError(null);
                      setAvatar(url);
                    }}
                    label="上传本地新头像或粘贴图片链接（点击下方保存生效）"
                    scene="avatar"
                    defaultAspectRatio="1:1"
                    cropShape="circle"
                    maxOutputDim={512}
                    allowUrlInput={true}
                  />
                </div>
              </motion.form>
            )}

            {/* SECTION 2: CREATOR CARD & AUTHOR NOTE */}
            {activeSection === 'creator' && isCreatorRole && (
              <motion.form
                key="section-creator"
                onSubmit={handleSubmit}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="bg-white rounded-2xl sm:rounded-3xl border border-[#ebe1d4] p-4 sm:p-7 shadow-xs space-y-6"
              >
                <div className="border-b border-stone-100 pb-4">
                  <h2 className="font-serif font-bold text-stone-900 text-base sm:text-lg">
                    创作者标签与「作者的话」
                  </h2>
                  <p className="text-xs text-stone-500 mt-1">
                    设置您的创作者分级标签与专属寄语卡，将同步展示于公开作者主页、名录与文章署名区
                  </p>
                </div>

                {/* Author Classification Tag: 全年龄 / R18 */}
                <div className="space-y-2.5">
                  <label className="text-xs font-bold text-stone-800 block">
                    创作者作品分级标签
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(['all_ages', 'r18'] as AuthorTagType[]).map((tagKey) => {
                      const meta = getAuthorTagMeta(tagKey);
                      const selected = authorTag === tagKey;
                      return (
                        <button
                          key={tagKey}
                          type="button"
                          onClick={() => setAuthorTag(tagKey)}
                          className={`min-h-[56px] p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex items-center justify-between gap-3 ${
                            selected
                              ? 'bg-[#faf6f0] border-stone-900 shadow-2xs ring-1 ring-stone-900/10'
                              : 'bg-white border-stone-200 hover:border-stone-300'
                          }`}
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold ${meta.badgeClass}`}
                              >
                                {meta.label}
                              </span>
                              <span className="text-xs font-bold text-stone-800">
                                {tagKey === 'all_ages' ? '全年龄向创作' : '成人向 / R18 创作'}
                              </span>
                            </div>
                            <p className="text-[11px] text-stone-500 truncate">{meta.description}</p>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
                              selected
                                ? 'bg-stone-900 border-stone-900 text-white'
                                : 'border-stone-300'
                            }`}
                          >
                            {selected && <Check className="w-3 h-3" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Update Schedule & Presets */}
                <div className="space-y-2.5">
                  <label
                    htmlFor="settings-author-schedule"
                    className="text-xs font-bold text-stone-800 flex items-center gap-1.5"
                  >
                    <Calendar className="h-4 w-4 text-indigo-600" />
                    <span>更新节奏 / 连载日程</span>
                  </label>
                  <input
                    id="settings-author-schedule"
                    type="text"
                    value={authorSchedule}
                    onChange={(e) => setAuthorSchedule(e.target.value)}
                    placeholder="例如：每周三、周六晚 20:00 更新"
                    maxLength={40}
                    className="min-h-[44px] block w-full rounded-xl border border-stone-200 bg-[#fdfaf6]/50 py-2.5 px-3.5 text-sm text-stone-900 placeholder-stone-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 transition-all"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {AUTHOR_SCHEDULE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAuthorSchedule(preset)}
                        className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                          authorSchedule.trim() === preset
                            ? 'bg-stone-900 text-white border-stone-900'
                            : 'bg-[#faf6f0] text-stone-600 border-[#e6dccf] hover:border-stone-400'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Author Note Theme Selector */}
                <div className="space-y-2.5">
                  <label className="text-xs font-bold text-stone-800 block">
                    「作者的话」信笺纸纹风格
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {(Object.keys(AUTHOR_NOTE_THEMES) as AuthorNoteTheme[]).map((themeKey) => {
                      const cfg = AUTHOR_NOTE_THEMES[themeKey];
                      const active = authorNoteTheme === themeKey;
                      return (
                        <button
                          key={themeKey}
                          type="button"
                          onClick={() => setAuthorNoteTheme(themeKey)}
                          className={`min-h-[56px] p-3 rounded-xl border text-left transition-all cursor-pointer ${
                            cfg.containerClass
                          } ${
                            active
                              ? 'ring-2 ring-stone-900/80 shadow-xs'
                              : 'opacity-80 hover:opacity-100'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-serif font-bold text-stone-900">
                              {cfg.label}
                            </span>
                            {active && <Check className="w-3.5 h-3.5 text-stone-900 shrink-0" />}
                          </div>
                          <p className="text-[10px] text-stone-500 mt-1 line-clamp-1">
                            {cfg.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Author Note Message */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="settings-author-note"
                      className="text-xs font-bold text-stone-800 flex items-center gap-1.5"
                    >
                      <Feather className="h-4 w-4 text-indigo-600" />
                      <span>作者的话（寄语与创作公告）</span>
                    </label>
                    <span className="text-[11px] font-mono text-stone-400">
                      {updatePlan.length} / 200
                    </span>
                  </div>
                  <textarea
                    id="settings-author-note"
                    value={updatePlan}
                    onChange={(e) => setUpdatePlan(e.target.value)}
                    placeholder="写给读者的创作宣言、近期排雷说明或更新随笔，支持换行展示..."
                    maxLength={200}
                    rows={4}
                    className="block w-full rounded-xl border border-stone-200 bg-[#fdfaf6]/50 py-3 px-3.5 text-sm text-stone-900 placeholder-stone-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 transition-all resize-y"
                  />
                </div>

                {/* Live Preview */}
                <div className="space-y-2 pt-1">
                  <span className="text-xs font-bold text-stone-600 block">
                    实时展示效果预览
                  </span>
                  <AuthorNoteCard
                    authorName={username.trim() || user.username}
                    authorTag={authorTag}
                    authorSchedule={authorSchedule}
                    updatePlan={updatePlan}
                    theme={authorNoteTheme}
                  />
                </div>
              </motion.form>
            )}

            {/* SECTION 3: READING PREFERENCES & MINOR LOCK */}
            {activeSection === 'preferences' && (
              <motion.form
                key="section-preferences"
                onSubmit={handleSubmit}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="bg-white rounded-2xl sm:rounded-3xl border border-[#ebe1d4] p-4 sm:p-7 shadow-xs space-y-5"
              >
                <div className="border-b border-stone-100 pb-4">
                  <h2 className="font-serif font-bold text-stone-900 text-base sm:text-lg">
                    阅读偏好与安全保护
                  </h2>
                  <p className="text-xs text-stone-500 mt-1">
                    管理 R18 分级内容过滤、封面自动模糊与青少年合规锁定机制
                  </p>
                </div>

                {effectiveMinorLock && (
                  <div className="rounded-2xl bg-amber-50 border border-amber-200/90 p-4 flex items-start gap-3 text-amber-950">
                    <ShieldCheck className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
                    <div className="space-y-1 text-xs leading-relaxed">
                      <p className="font-bold">青少年合规内容保护已锁定生效</p>
                      <p className="text-amber-800">
                        根据您的出生日期核验（当前未满 18 周岁），系统已强制开启并锁定「过滤 R18 敏感内容」与「自动模糊 R18 封面与配图」，年满 18 周岁后将自动解锁自主调节权限。
                      </p>
                    </div>
                  </div>
                )}

                {/* R18 Content Filtering Toggle */}
                <div className="bg-[#faf6f0] p-4 sm:p-5 rounded-2xl border border-[#ebe1d4] flex items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <h4 className="text-xs sm:text-sm font-bold text-stone-800">
                        过滤 R18 敏感内容
                      </h4>
                      {effectiveMinorLock && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
                          <Lock className="h-3 w-3" />
                          已锁定开启
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-stone-500 leading-relaxed">
                      开启后，社区列表、系列名录与文章详情将自动屏蔽成人向分级内容。
                    </p>
                  </div>
                  <label
                    className={`relative inline-flex items-center select-none shrink-0 min-h-[44px] min-w-[48px] justify-end ${
                      effectiveMinorLock ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={effectiveMinorLock ? true : filterR18}
                      disabled={effectiveMinorLock}
                      onChange={(e) => handleFilterR18Toggle(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-stone-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-1/2 after:-translate-y-1/2 after:right-[22px] after:bg-white after:border-stone-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600" />
                  </label>
                </div>

                {/* R18 Auto-Blur Toggle */}
                <div className="bg-[#faf6f0] p-4 sm:p-5 rounded-2xl border border-[#ebe1d4] flex items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <h4 className="text-xs sm:text-sm font-bold text-stone-800">
                        自动模糊 R18 封面与配图
                      </h4>
                      {effectiveMinorLock && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
                          <Lock className="h-3 w-3" />
                          已锁定开启
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-stone-500 leading-relaxed">
                      浏览作品封面与配图时自动应用模糊遮罩保护，成年读者可按需点击预览。
                    </p>
                  </div>
                  <label
                    className={`relative inline-flex items-center select-none shrink-0 min-h-[44px] min-w-[48px] justify-end ${
                      effectiveMinorLock ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={effectiveMinorLock ? true : autoBlurR18}
                      disabled={effectiveMinorLock}
                      onChange={(e) => handleAutoBlurR18Toggle(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-stone-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-1/2 after:-translate-y-1/2 after:right-[22px] after:bg-white after:border-stone-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600" />
                  </label>
                </div>

                {/* Reset R18 Dismissal Prompts */}
                <div className="bg-[#faf6f0] p-4 sm:p-5 rounded-2xl border border-[#ebe1d4] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <h4 className="text-xs sm:text-sm font-bold text-stone-800">
                      重置 R18 敏感提示弹窗
                    </h4>
                    <p className="text-xs text-stone-500 leading-relaxed">
                      如果您曾选择「今日不再提醒」或「不再提醒」，可在此恢复访问提示确认弹窗。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      safeLocalStorage.removeItem('r18_warning_dismiss_date');
                      safeLocalStorage.removeItem('r18_warning_dismiss_permanent');
                      setResetSuccess(true);
                      setTimeout(() => setResetSuccess(false), 2000);
                    }}
                    className={`min-h-[44px] px-4 py-2 border text-xs font-bold rounded-xl transition-colors cursor-pointer shrink-0 self-start sm:self-auto ${
                      resetSuccess
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-white border-stone-200 text-stone-700 hover:border-indigo-500 hover:text-indigo-700'
                    }`}
                  >
                    {resetSuccess ? '已重置成功 ✓' : '恢复弹窗提示'}
                  </button>
                </div>
              </motion.form>
            )}

            {/* SECTION 4: SECURITY CENTER & ACCOUNT DEACTIVATION */}
            {activeSection === 'security' && (
              <motion.div
                key="section-security"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="bg-white rounded-2xl sm:rounded-3xl border border-[#ebe1d4] p-4 sm:p-7 shadow-xs space-y-5 overflow-hidden"
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-stone-100 pb-4">
                  <div className="min-w-0">
                    <h2 className="font-serif font-bold text-stone-900 text-base sm:text-lg">
                      账号安全、多身份绑定与注销
                    </h2>
                    <p className="text-xs text-stone-500 mt-1 truncate">
                      {currentDisplayEmail
                        ? `当前绑定邮箱：${currentDisplayEmail}`
                        : '管理第三方身份绑定、登录密码、安全邮箱或永久注销'}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 rounded-xl bg-[#f5efe6] p-1 shrink-0 relative">
                    {(
                      [
                        { id: 'identities', label: '身份绑定' },
                        { id: 'password', label: '修改密码' },
                        { id: 'email', label: '换绑邮箱' },
                        { id: 'deactivate', label: '注销账号' },
                      ] as const
                    ).map((tab) => {
                      const active = securityTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setSecurityTab(tab.id);
                            if (tab.id !== 'email') clearEmailFeedback();
                            if (tab.id !== 'password') {
                              setPasswordError(null);
                              setPasswordSuccess(null);
                            }
                          }}
                          className={`relative z-10 min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? tab.id === 'deactivate'
                                ? 'text-rose-700'
                                : 'text-indigo-700'
                              : 'text-stone-500 hover:text-stone-800'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="settings-security-tab-pill"
                              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                              className="absolute inset-0 rounded-lg bg-white shadow-2xs -z-10"
                            />
                          )}
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <AnimatePresence mode="wait" initial={false}>
                  {securityTab === 'identities' && (
                    <motion.div
                      key="security-tab-identities"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                    >
                      <IdentityBindingManager
                        currentUserId={user.uid}
                        isMockUser={user.uid.startsWith('mock-')}
                      />
                    </motion.div>
                  )}

                  {securityTab === 'password' && (
                    <motion.div
                      key="security-tab-password"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                      className="space-y-4"
                    >
                      <AnimatePresence initial={false}>
                        {passwordError && (
                          <motion.div
                            key="password-error-banner"
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            className="rounded-xl bg-rose-50 border border-rose-100 p-3.5 text-xs text-rose-800 font-medium flex items-start gap-2"
                          >
                            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                            <span>{passwordError}</span>
                          </motion.div>
                        )}
                        {passwordSuccess && (
                          <motion.div
                            key="password-success-banner"
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            className="rounded-xl bg-emerald-50 border border-emerald-200/80 p-3.5 text-xs text-emerald-900 font-medium flex items-start gap-2"
                          >
                            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{passwordSuccess}</span>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      <form onSubmit={handlePasswordUpdateSubmit} className="space-y-4" noValidate>
                        <div className="space-y-1.5">
                          <label
                            htmlFor="settings-new-password-input"
                            className="text-xs font-bold text-stone-700 flex items-center gap-1.5"
                          >
                            <Lock className="h-3.5 w-3.5 text-indigo-500" />
                            <span>设置新密码</span>
                          </label>
                          <div className="relative">
                            <Lock className="h-4 w-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="settings-new-password-input"
                              type={showNewPassword ? 'text' : 'password'}
                              autoComplete="new-password"
                              value={newPassword}
                              onChange={(e) => {
                                setNewPassword(e.target.value);
                                if (passwordError || passwordSuccess) {
                                  setPasswordError(null);
                                  setPasswordSuccess(null);
                                }
                              }}
                              onBlur={() => setTouchedNewPassword(true)}
                              disabled={passwordSaving}
                              placeholder="至少 6 位，含大小写字母、数字与特殊符号"
                              className="min-h-[44px] w-full pl-10 pr-11 py-2.5 rounded-xl border border-stone-200 bg-[#fdfaf6]/40 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 transition-all disabled:opacity-60"
                            />
                            <button
                              type="button"
                              onClick={() => setShowNewPassword((prev) => !prev)}
                              className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-stone-400 hover:text-stone-600 rounded-lg cursor-pointer"
                              aria-label={showNewPassword ? '隐藏新密码' : '显示新密码'}
                            >
                              {showNewPassword ? (
                                <EyeOff className="h-4 w-4" />
                              ) : (
                                <Eye className="h-4 w-4" />
                              )}
                            </button>
                          </div>
                          {newPasswordFieldError && (
                            <p className="text-[11px] font-medium text-rose-600">
                              {newPasswordFieldError}
                            </p>
                          )}
                          <PasswordPolicyChecklist password={newPassword} />
                        </div>

                        <div className="space-y-1.5">
                          <label
                            htmlFor="settings-confirm-password-input"
                            className="text-xs font-bold text-stone-700 flex items-center gap-1.5"
                          >
                            <Lock className="h-3.5 w-3.5 text-indigo-500" />
                            <span>确认新密码</span>
                          </label>
                          <div className="relative">
                            <Lock className="h-4 w-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="settings-confirm-password-input"
                              type={showConfirmNewPassword ? 'text' : 'password'}
                              autoComplete="new-password"
                              value={confirmNewPassword}
                              onChange={(e) => {
                                setConfirmNewPassword(e.target.value);
                                if (passwordError || passwordSuccess) {
                                  setPasswordError(null);
                                  setPasswordSuccess(null);
                                }
                              }}
                              onBlur={() => setTouchedConfirmNewPassword(true)}
                              disabled={passwordSaving}
                              placeholder="请再次输入新密码"
                              className="min-h-[44px] w-full pl-10 pr-11 py-2.5 rounded-xl border border-stone-200 bg-[#fdfaf6]/40 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 transition-all disabled:opacity-60"
                            />
                            <button
                              type="button"
                              onClick={() => setShowConfirmNewPassword((prev) => !prev)}
                              className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-stone-400 hover:text-stone-600 rounded-lg cursor-pointer"
                              aria-label={showConfirmNewPassword ? '隐藏确认新密码' : '显示确认新密码'}
                            >
                              {showConfirmNewPassword ? (
                                <EyeOff className="h-4 w-4" />
                              ) : (
                                <Eye className="h-4 w-4" />
                              )}
                            </button>
                          </div>
                          {confirmNewPasswordFieldError && (
                            <p className="text-[11px] font-medium text-rose-600">
                              {confirmNewPasswordFieldError}
                            </p>
                          )}
                        </div>

                        <button
                          type="submit"
                          disabled={passwordSaving}
                          className="min-h-[44px] w-full sm:w-auto sm:min-w-[180px] px-5 py-2.5 rounded-xl bg-stone-900 text-white hover:bg-indigo-600 disabled:opacity-50 transition-colors text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                        >
                          {passwordSaving ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" />
                              <span>正在更新密码...</span>
                            </>
                          ) : (
                            <>
                              <KeyRound className="h-4 w-4" />
                              <span>更新登录密码</span>
                            </>
                          )}
                        </button>

                        <AuthSecurityRulesNotice />
                      </form>
                    </motion.div>
                  )}

                  {securityTab === 'email' && (
                    <motion.div
                      key="security-tab-email"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                      className="space-y-4"
                    >
                      <AnimatePresence initial={false}>
                        {emailBanNotice && (
                          <motion.div
                            key="email-ban-banner"
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-900 space-y-2 text-left"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 font-bold text-rose-800">
                                <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600" />
                                <span>账号封禁拦截通知</span>
                              </div>
                              <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-700 font-bold text-[10px]">
                                {emailBanNotice.bannedUntil
                                  ? formatBanDurationRemaining(emailBanNotice.bannedUntil)
                                  : '永久封禁'}
                              </span>
                            </div>
                            <div className="bg-white/80 border border-rose-100 rounded-xl px-3 py-2 space-y-1 text-[11px] text-rose-800">
                              <p>
                                <span className="font-bold">封禁理由：</span>
                                {emailBanNotice.reason || '违反社区管理规范'}
                              </p>
                              <p>
                                <span className="font-bold">解封时间：</span>
                                {emailBanNotice.bannedUntil
                                  ? `${formatBannedUntilDateTime(emailBanNotice.bannedUntil)}（到期自动解封）`
                                  : '永久封禁'}
                              </p>
                            </div>
                          </motion.div>
                        )}

                        {emailError && !emailBanNotice && (
                          <motion.div
                            key="email-error-banner"
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            className="rounded-xl bg-rose-50 border border-rose-100 p-3.5 text-xs text-rose-800 font-medium flex items-start gap-2"
                          >
                            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                            <span>{emailError}</span>
                          </motion.div>
                        )}

                        {emailSuccess && (
                          <motion.div
                            key="email-success-banner"
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            className="rounded-xl bg-emerald-50 border border-emerald-200/80 p-3.5 text-xs text-emerald-900 font-medium flex items-start gap-2"
                          >
                            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{emailSuccess}</span>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      <AnimatePresence mode="wait" initial={false}>
                        {emailChangeStep === 'input' ? (
                          <motion.form
                            key="email-step-input"
                            initial={{ opacity: 0, x: -10 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: -10 }}
                            transition={{ duration: 0.18 }}
                            onSubmit={handleRequestEmailChangeSubmit}
                            className="space-y-4"
                            noValidate
                          >
                            <div className="space-y-1.5">
                              <label
                                htmlFor="settings-new-email-input"
                                className="text-xs font-bold text-stone-700 flex items-center gap-1.5"
                              >
                                <Mail className="h-3.5 w-3.5 text-indigo-500" />
                                <span>新绑定邮箱</span>
                              </label>
                              <div className="relative">
                                <Mail className="h-4 w-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                  id="settings-new-email-input"
                                  type="email"
                                  autoComplete="email"
                                  value={newEmailInput}
                                  onChange={(e) => {
                                    setNewEmailInput(e.target.value);
                                    if (emailError || emailSuccess || emailBanNotice) {
                                      clearEmailFeedback();
                                    }
                                  }}
                                  onBlur={() => setTouchedNewEmail(true)}
                                  disabled={emailSaving || emailResending}
                                  placeholder="请输入新的常用电子邮箱"
                                  className="min-h-[44px] w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-stone-200 bg-[#fdfaf6]/40 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 transition-all disabled:opacity-60"
                                />
                              </div>
                              {newEmailFieldError && (
                                <p className="text-[11px] font-medium text-rose-600">
                                  {newEmailFieldError}
                                </p>
                              )}
                            </div>

                            <button
                              type="submit"
                              disabled={emailSaving || emailResending}
                              className="min-h-[44px] w-full sm:w-auto sm:min-w-[190px] px-5 py-2.5 rounded-xl bg-stone-900 text-white hover:bg-indigo-600 disabled:opacity-50 transition-colors text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                            >
                              {emailSaving ? (
                                <>
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                  <span>正在校验并发送验证码...</span>
                                </>
                              ) : (
                                <>
                                  <Mail className="h-4 w-4" />
                                  <span>发送 6 位换绑验证码</span>
                                </>
                              )}
                            </button>

                            <AuthSecurityRulesNotice />
                          </motion.form>
                        ) : (
                          <motion.form
                            key="email-step-otp"
                            initial={{ opacity: 0, x: 10 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: 10 }}
                            transition={{ duration: 0.18 }}
                            onSubmit={handleVerifyEmailChangeOtp}
                            className="space-y-4"
                            noValidate
                          >
                            <div className="rounded-2xl bg-indigo-50/60 border border-indigo-100 p-3.5 text-xs text-indigo-950 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold flex items-center gap-1.5 truncate">
                                  <Mail className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                                  <span className="truncate">
                                    目标新邮箱：{pendingNewEmail || normalizedNewEmail}
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  disabled={emailSaving || emailResending}
                                  onClick={() => {
                                    setEmailChangeStep('input');
                                    setEmailChangeOtp('');
                                    clearEmailFeedback();
                                  }}
                                  className="text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer shrink-0 disabled:opacity-50"
                                >
                                  修改新邮箱
                                </button>
                              </div>
                              <p className="text-[11px] text-indigo-700/80 flex items-center gap-1">
                                <Clock className="h-3 w-3 shrink-0" />
                                <span>{OTP_POLICY_HINT}，支持直接粘贴 6 位数字</span>
                              </p>
                            </div>

                            <div className="space-y-2">
                              <label className="text-xs font-bold text-stone-700 block">
                                请输入新邮箱收到的 6 位验证码
                              </label>
                              <OtpCodeInput
                                value={emailChangeOtp}
                                onChange={(val) => {
                                  setEmailChangeOtp(val);
                                  if (emailError || emailBanNotice) {
                                    setEmailError(null);
                                    setEmailBanNotice(null);
                                  }
                                }}
                                disabled={emailSaving || emailResending}
                                hasError={Boolean(emailError || emailBanNotice)}
                                idPrefix="email-change-otp"
                              />
                            </div>

                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <button
                                type="submit"
                                disabled={emailSaving || emailResending || emailChangeOtp.length !== 6}
                                className="min-h-[44px] sm:min-w-[180px] px-5 py-2.5 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                              >
                                {emailSaving ? (
                                  <>
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                    <span>正在核验换绑...</span>
                                  </>
                                ) : (
                                  <span>确认并完成换绑</span>
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={handleResendEmailChangeOtp}
                                disabled={emailSaving || emailResending || emailCooldown > 0}
                                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-stone-50 border border-stone-200 text-indigo-600 hover:bg-indigo-50/60 transition-colors cursor-pointer disabled:opacity-50"
                              >
                                {emailResending ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <RefreshCw className="h-3.5 w-3.5" />
                                )}
                                <span>
                                  {emailCooldown > 0
                                    ? `重新发送 (${emailCooldown}s)`
                                    : '重新发送验证码'}
                                </span>
                              </button>
                            </div>

                            <AuthSecurityRulesNotice />
                          </motion.form>
                        )}
                      </AnimatePresence>
                    </motion.div>
                  )}

                  {securityTab === 'deactivate' && (
                    <motion.div
                      key="security-tab-deactivate"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                      className="space-y-4"
                    >
                      <div className="rounded-2xl bg-rose-50/60 border border-rose-200/80 p-5 space-y-4">
                        <div className="flex items-start gap-3">
                          <div className="p-2.5 rounded-xl bg-rose-100 text-rose-700 shrink-0">
                            <AlertTriangle className="h-5 w-5" />
                          </div>
                          <div className="space-y-1">
                            <h3 className="text-sm font-bold text-rose-950">
                              永久注销「欲衡阁」账号
                            </h3>
                            <p className="text-xs text-rose-800/90 leading-relaxed">
                              注销账号为不可逆操作，完成后您的数据将立即被彻底清理且无法通过原账号登录。
                            </p>
                          </div>
                        </div>

                        <ul className="space-y-2 text-xs text-rose-900/90 bg-white/80 rounded-xl border border-rose-100 p-4 list-disc list-inside leading-relaxed">
                          <li>清空您的个人资料、绑定邮箱、生日记录、书架收藏、阅读历史与打卡统计。</li>
                          <li>永久移除您发表的所有文章、连载系列、评论留言、书单及私信会话。</li>
                          <li>您的公开主页链接与过往引用的头像位置将统一显示为「已注销用户」，不残留隐私信息。</li>
                          <li>注销完成后当前登录凭证立即失效并退出系统。</li>
                        </ul>

                        {user.role === 'owner' ? (
                          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900 font-medium">
                            站长账号受系统保护，不支持直接自助注销；如需注销请先联系系统移交站长权限。
                          </div>
                        ) : (
                          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
                            <span className="text-xs text-stone-600">
                              当前操作账号：<span className="font-semibold text-stone-900">{user.username}</span>
                            </span>
                            <button
                              type="button"
                              onClick={openDeactivateFlow}
                              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors shadow-xs cursor-pointer shrink-0"
                            >
                              <Trash2 className="h-4 w-4" />
                              <span>申请永久注销账号</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            )}

            {/* SECTION 5: APP VERSION & MULTI-PLATFORM CLIENT */}
            {activeSection === 'client' && (
              <motion.div
                key="section-client"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="bg-white rounded-2xl sm:rounded-3xl border border-[#ebe1d4] p-4 sm:p-7 shadow-xs space-y-5"
              >
                <div className="border-b border-stone-100 pb-4">
                  <h2 className="font-serif font-bold text-stone-900 text-base sm:text-lg">
                    应用版本与多端客户端
                  </h2>
                  <p className="text-xs text-stone-500 mt-1">
                    查看当前运行环境、历史更新日志或下载桌面端 / Android 客户端安装包
                  </p>
                </div>

                <div className="bg-[#faf6f0] p-4 sm:p-5 rounded-2xl border border-[#ebe1d4] space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <h4 className="text-xs sm:text-sm font-bold text-stone-800 flex items-center gap-1.5">
                        <Sparkles className="h-4 w-4 text-indigo-600" />
                        <span>欲衡阁多端阅读客户端</span>
                      </h4>
                      <p className="text-xs text-stone-500 font-mono">
                        当前版本 v{CURRENT_APP_VERSION} · 运行环境：{platformEnv.runtimeLabel}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {onOpenChangelog && (
                      <button
                        type="button"
                        onClick={onOpenChangelog}
                        className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100/80 text-indigo-700 text-xs font-bold rounded-xl transition-colors cursor-pointer"
                      >
                        <History className="h-4 w-4" />
                        <span>查看历史更新</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openDownloadUrl(getGitHubReleasesPageUrl())}
                      className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 border border-stone-200 bg-white hover:border-indigo-500 hover:text-indigo-700 text-stone-700 text-xs font-bold rounded-xl transition-colors cursor-pointer"
                    >
                      <span>GitHub Releases</span>
                      <ExternalLink className="h-4 w-4" />
                    </button>
                    {onOpenDownloads && (
                      <DownloadCenterButton variant="settings" onClick={onOpenDownloads} />
                    )}
                  </div>
                </div>

                <div className="bg-[#faf6f0] p-4 rounded-2xl border border-[#ebe1d4] flex gap-3">
                  <ShieldCheck className="h-5 w-5 text-indigo-600 shrink-0 mt-0.5" />
                  <div className="text-xs text-stone-600 leading-relaxed">
                    <span className="font-bold block text-stone-800 mb-0.5">当前账号级别</span>
                    您的账号角色为 <span className="font-bold text-indigo-700">{roleLabel}</span>，资料变更均通过安全加密通道与云端同步。
                  </div>
                </div>

                {onOpenLegalDoc && (
                  <div className="pt-2 border-t border-stone-100 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
                    <span>社区规范与合规协议</span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => onOpenLegalDoc('terms')}
                        className="font-semibold text-indigo-700 hover:underline cursor-pointer"
                      >
                        《欲衡阁服务条款》
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenLegalDoc('privacy')}
                        className="font-semibold text-indigo-700 hover:underline cursor-pointer"
                      >
                        《欲衡阁隐私政策》
                      </button>
                    </div>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Sticky Bottom Save Action Bar for Profile Sections */}
          <AnimatePresence>
            {showProfileSaveBar && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                transition={{ duration: 0.18 }}
                className="sticky bottom-3 z-20 pb-safe"
              >
                <div
                  className={`rounded-2xl border p-3 sm:p-4 shadow-lg backdrop-blur-md transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    hasUnsavedChanges
                      ? 'bg-[#fdfaf6]/95 border-amber-300/90'
                      : isSaved
                        ? 'bg-emerald-50/95 border-emerald-200'
                        : 'bg-white/95 border-[#ebe1d4]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 text-xs min-w-0">
                    {isSaving ? (
                      <>
                        <Loader2 className="h-4 w-4 text-indigo-600 animate-spin shrink-0" />
                        <span className="font-semibold text-stone-700 truncate">
                          正在保存并同步至云端...
                        </span>
                      </>
                    ) : isSaved ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                        <span className="font-semibold text-emerald-800 truncate">
                          {saveToastText || '已保存并同步数据'}
                        </span>
                      </>
                    ) : hasUnsavedChanges ? (
                      <>
                        <span className="h-2.5 w-2.5 rounded-full bg-amber-500 animate-pulse shrink-0" />
                        <span className="font-semibold text-amber-900 truncate">
                          检测到未保存修改，记得点击右侧按钮同步
                        </span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-4 w-4 text-stone-400 shrink-0" />
                        <span className="text-stone-500 truncate">当前资料已与云端保持同步</span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    {hasUnsavedChanges && (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={handleResetUnsavedChanges}
                        className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-xs font-semibold text-stone-600 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>放弃更改</span>
                      </button>
                    )}

                    <motion.button
                      type="button"
                      disabled={isSaving}
                      onClick={() => handleSubmit()}
                      whileTap={{ scale: 0.98 }}
                      className={`min-h-[44px] flex-1 sm:flex-initial sm:min-w-[164px] px-5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors shadow-sm cursor-pointer disabled:opacity-60 ${
                        isSaved
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : hasUnsavedChanges
                            ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-600/20'
                            : 'bg-stone-900 hover:bg-indigo-600 text-white'
                      }`}
                    >
                      {isSaving ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>保存中...</span>
                        </>
                      ) : isSaved ? (
                        <>
                          <Check className="h-4 w-4" />
                          <span>已保存并同步</span>
                        </>
                      ) : (
                        <>
                          <Save className="h-4 w-4" />
                          <span>保存并同步数据</span>
                        </>
                      )}
                    </motion.button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Aligned Banned Email Interception Modal */}
      <AnimatePresence>
        {showEmailBanModal && emailBanNotice && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/50 backdrop-blur-xs"
            onClick={() => setShowEmailBanModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-white rounded-3xl border border-rose-100 p-6 shadow-2xl space-y-4 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-2xl bg-rose-50 text-rose-600 shrink-0">
                  <ShieldAlert className="h-6 w-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold font-display text-stone-900">
                    邮箱已被封禁拦截
                  </h3>
                  <p className="text-[11px] text-rose-600 font-semibold">
                    系统已阻断本次换绑请求，无法使用该邮箱
                  </p>
                </div>
              </div>

              <div className="space-y-2.5 text-xs text-stone-600 leading-relaxed">
                <p className="font-medium text-stone-800">
                  该邮箱关联账号正处于封禁状态，请核对下方封禁详情或更换其他未封禁邮箱：
                </p>
                {emailBanNotice.email && (
                  <p className="text-[11px] text-stone-500 font-mono bg-stone-50 border border-stone-100 rounded-xl px-3 py-1.5">
                    关联邮箱：{emailBanNotice.email}
                  </p>
                )}
                <div className="rounded-xl bg-rose-50/75 border border-rose-100 p-3 space-y-1.5 text-[11px] text-rose-800">
                  <div>
                    <span className="font-bold text-rose-900">封禁理由：</span>
                    <span>{emailBanNotice.reason || '违反社区管理规范'}</span>
                  </div>
                  <div>
                    <span className="font-bold text-rose-900">封禁期限：</span>
                    {emailBanNotice.bannedUntil ? (
                      <span>
                        {formatBannedUntilDateTime(emailBanNotice.bannedUntil)} 自动解封（
                        {formatBanDurationRemaining(emailBanNotice.bannedUntil)}）
                      </span>
                    ) : (
                      <span className="font-bold text-rose-700">永久封禁</span>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowEmailBanModal(false)}
                className="min-h-[44px] w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                我知道了
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Two-Step Permanent Account Deactivation Modal */}
      <AnimatePresence>
        {showDeactivateModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/60 backdrop-blur-xs"
            onClick={() => !deactivateLoading && setShowDeactivateModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-[#fdfaf6] rounded-3xl border border-rose-200 p-6 shadow-2xl space-y-5 text-left"
            >
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-2xl bg-rose-100 text-rose-600 shrink-0">
                  <AlertTriangle className="h-6 w-6" />
                </div>
                <div>
                  <h3 className="text-base font-serif font-bold text-stone-900">
                    {deactivateStep === 1 ? '第一步：确认注销风险' : '第二步：最终安全核验'}
                  </h3>
                  <p className="text-xs text-rose-700 mt-0.5">
                    操作完成后账号将立即注销，所有个人数据无法找回
                  </p>
                </div>
              </div>

              {deactivateError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 font-medium flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{deactivateError}</span>
                </div>
              )}

              {deactivateStep === 1 ? (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-white border border-[#ebe1d4] p-4 space-y-2 text-xs text-stone-700 leading-relaxed">
                    <p>
                      <span className="font-bold text-stone-900">待注销账号：</span>
                      {user.username}
                      {currentDisplayEmail ? `（${currentDisplayEmail}）` : ''}
                    </p>
                    <p className="text-stone-500">
                      您的个人档案、头像、作品、连载、评论、书架及私信将被永久清理，公开引用的位置仅保留「已注销用户」状态展示。
                    </p>
                  </div>

                  <label className="flex items-start gap-2.5 cursor-pointer select-none min-h-[44px] py-1">
                    <input
                      type="checkbox"
                      checked={deactivateAck}
                      onChange={(e) => {
                        setDeactivateAck(e.target.checked);
                        setDeactivateError(null);
                      }}
                      className="mt-0.5 h-4 w-4 rounded border-stone-300 text-rose-600 focus:ring-rose-500"
                    />
                    <span className="text-xs text-stone-700 leading-relaxed">
                      我已知晓永久注销不可撤销，并同意清除当前账号下的所有创作内容与个人隐私数据。
                    </span>
                  </label>

                  <div className="flex gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowDeactivateModal(false)}
                      className="min-h-[44px] flex-1 py-2.5 rounded-xl border border-stone-200 bg-white text-xs font-bold text-stone-600 hover:bg-stone-50 cursor-pointer"
                    >
                      暂不注销
                    </button>
                    <button
                      type="button"
                      disabled={!deactivateAck}
                      onClick={() => {
                        setDeactivateError(null);
                        setDeactivateStep(2);
                      }}
                      className="min-h-[44px] flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-45 text-white text-xs font-bold transition-colors cursor-pointer"
                    >
                      继续下一步
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="deactivate-phrase-input"
                      className="text-xs font-bold text-stone-800 block"
                    >
                      请在下方输入 <span className="text-rose-600 font-mono">「{CONFIRM_DEACTIVATE_PHRASE}」</span> 以确认执行
                    </label>
                    <input
                      id="deactivate-phrase-input"
                      type="text"
                      value={deactivatePhraseInput}
                      disabled={deactivateLoading}
                      onChange={(e) => {
                        setDeactivatePhraseInput(e.target.value);
                        setDeactivateError(null);
                      }}
                      placeholder={`请输入 ${CONFIRM_DEACTIVATE_PHRASE}`}
                      className="min-h-[44px] w-full rounded-xl border border-rose-200 bg-white px-3.5 py-2.5 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-rose-200 focus:border-rose-500"
                    />
                  </div>

                  <div className="flex gap-3 pt-1">
                    <button
                      type="button"
                      disabled={deactivateLoading}
                      onClick={() => setDeactivateStep(1)}
                      className="min-h-[44px] flex-1 py-2.5 rounded-xl border border-stone-200 bg-white text-xs font-bold text-stone-600 hover:bg-stone-50 cursor-pointer disabled:opacity-50"
                    >
                      返回上一步
                    </button>
                    <button
                      type="button"
                      disabled={
                        deactivateLoading ||
                        deactivatePhraseInput.trim() !== CONFIRM_DEACTIVATE_PHRASE
                      }
                      onClick={handleConfirmDeactivateAccount}
                      className="min-h-[44px] flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-45 text-white text-xs font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      {deactivateLoading ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>正在注销清理...</span>
                        </>
                      ) : (
                        <>
                          <Trash2 className="h-4 w-4" />
                          <span>确认永久注销</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Avatar Image Cropper Modal */}
      <AnimatePresence>
        {croppingAvatarUrl && (
          <ImageCropper
            imageSrc={croppingAvatarUrl}
            title="剪裁用户头像"
            defaultAspectRatio="1:1"
            cropShape="circle"
            maxOutputDim={512}
            onCropComplete={async (cropped) => {
              setCroppingAvatarUrl(null);
              setIsUploadingCroppedAvatar(true);
              setError(null);
              try {
                const uploaded = await uploadImageToCloudinary(cropped, {
                  scene: 'avatar',
                  filename: `avatar_${user.uid}_${Date.now()}`,
                  maxDimension: 512,
                });
                setAvatar(uploaded.secureUrl);
              } catch (uploadErr: any) {
                setError(uploadErr?.message || '裁剪后头像上传失败，请重试');
              } finally {
                setIsUploadingCroppedAvatar(false);
              }
            }}
            onCancel={() => setCroppingAvatarUrl(null)}
          />
        )}
      </AnimatePresence>
    </motion.div>
  );
}
