import React, { useState, useEffect } from 'react';
import debounce from 'lodash.debounce';
import type { User as SupabaseAuthUser } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import {
  supabase,
  SUPABASE_URL,
  NATIVE_OAUTH_REDIRECT_URL,
  DEFAULT_AVATAR_URL,
  exchangeOAuthCallbackUrl,
  isBootstrapOwnerEmail,
  isSupabaseTransientOrRateLimitError,
} from './lib/supabase';
import {
  BannedAccountError,
  buildBannedMessage,
  extractBanStatusFromRecord,
  forceSignOutAndClearLocalSession,
  formatBanDurationRemaining,
  formatBannedUntilDateTime,
  isOtpRecoveryFlowInProgress,
  verifyAndClaimAuthenticatedProfile,
} from './lib/authService';
import { tryCloseTopOverlay, useOverlayBackHandler } from './utils/backNavigation';
import * as supabaseDb from './lib/supabaseDb';
import { AppUser, Notification } from './types';
import Login, { AuthBanNotice } from './components/Login';
import Register from './components/Register';
import Home from './components/Home';
import Write from './components/Write';
import PostDetail from './components/PostDetail';
import Admin from './components/Admin';
import Profile from './components/Profile';
import Settings, { SettingsSectionKey } from './components/Settings';
import Onboarding from './components/Onboarding';
import Bookshelf from './components/Bookshelf';
import Messages from './components/Messages';
import AuthorProfile from './components/AuthorProfile';
import CustomerService from './components/CustomerService';
import BossKeyOverlay from './components/BossKeyOverlay';
import DownloadCenterButton from './components/DownloadCenterButton';
import DownloadCenterModal from './components/DownloadCenterModal';
import ChangelogModal from './components/ChangelogModal';
import LegalPages from './components/LegalPages';
import ToastHost from './components/ToastHost';
import { motion, AnimatePresence, MotionConfig } from 'motion/react';
import { BookOpen, User, Shield, Compass, LogOut, Settings as SettingsIcon, Loader2, Bell, BellRing, Heart, UserPlus, Check, Trash2, Bookmark, MessageSquare, ShieldAlert, ShieldCheck, Menu, X, PenTool, Headphones, ExternalLink, History } from 'lucide-react';
import { safeLocalStorage, safeSessionStorage } from './utils/safeStorage';
import { CURRENT_APP_VERSION, getGitHubReleasesPageUrl } from './utils/appUpdater';
import { detectPlatformEnvironment, openDownloadUrl } from './utils/platform';
import { showAppToast } from './utils/toast';
import { getAutoBlurR18, setAutoBlurR18, triggerSafeModeReset } from './utils/r18Privacy';
import { DEFAULT_AVATAR_FALLBACK_URL, getDisplayImageUrl } from './utils/imageUtils';
import {
  clearClientDataCache,
  isQuotaPaused,
  markQuotaPaused,
} from './utils/dataCache';
import { mongoClient } from './lib/mongoClient';
import { isMinorFromBirthday } from './utils/ageCompliance';

function applyMinorComplianceToUser(profile: AppUser): AppUser {
  if (!isMinorFromBirthday(profile.birthday)) return profile;
  return {
    ...profile,
    filterR18: true,
    autoBlurR18: true,
  };
}

function isDeactivatedRecord(profile?: Partial<AppUser> | null): boolean {
  return Boolean(profile && (profile.isDeactivated || profile.status === 'deactivated'));
}

const SUPABASE_PROJECT_REF = (() => {
  try {
    return new URL(SUPABASE_URL).hostname.split('.')[0] || 'orvyeueymeohrpubdmdu';
  } catch {
    return 'orvyeueymeohrpubdmdu';
  }
})();

interface AppNavSnapshot {
  route: string;
  selectedPostId: string | null;
  selectedAuthorId: string | null;
  editingPostId: string | null;
  activeMessageUserId: string | null;
}

function isSameNavSnapshot(
  a?: Partial<AppNavSnapshot> | null,
  b?: Partial<AppNavSnapshot> | null
): boolean {
  if (!a || !b) return false;
  return (
    a.route === b.route &&
    (a.selectedPostId ?? null) === (b.selectedPostId ?? null) &&
    (a.selectedAuthorId ?? null) === (b.selectedAuthorId ?? null) &&
    (a.editingPostId ?? null) === (b.editingPostId ?? null) &&
    (a.activeMessageUserId ?? null) === (b.activeMessageUserId ?? null)
  );
}

interface AppLocalSnapshotCache {
  userProfiles: Record<string, AppUser>;
  notificationsByUid: Record<string, Notification[]>;
  notifiedIds: Set<string>;
}

interface QueryCacheEntry<T = unknown> {
  conditionsSig: string;
  data: T;
  cachedAt: number;
  expiresAt: number;
}

function stableSerialize(value: unknown): string {
  if (value === null || value === undefined) return String(value);
  if (typeof value !== 'object') return JSON.stringify(value);
  if (value instanceof Date) return `"Date:${value.toISOString()}"`;
  const maybeTs = value as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
  if (typeof maybeTs.toMillis === 'function') {
    return `"Timestamp:${maybeTs.toMillis()}"`;
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableSerialize(record[k])}`).join(',')}}`;
}

function isDeepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  }
  const aTs = a as { toMillis?: () => number };
  const bTs = b as { toMillis?: () => number };
  if (typeof aTs.toMillis === 'function' || typeof bTs.toMillis === 'function') {
    return (
      typeof aTs.toMillis === 'function' &&
      typeof bTs.toMillis === 'function' &&
      aTs.toMillis() === bTs.toMillis()
    );
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!isDeepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  const keysA = Object.keys(recA).filter((k) => recA[k] !== undefined);
  const keysB = Object.keys(recB).filter((k) => recB[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(recB, key)) return false;
    if (!isDeepEqual(recA[key], recB[key])) return false;
  }
  return true;
}

function isBackendNetworkOrTransientError(err: unknown): boolean {
  return isSupabaseTransientOrRateLimitError(err);
}

type ParsedLocationTarget =
  | { kind: 'user-profile'; userId: string }
  | { kind: 'short-post'; shortId: string }
  | { kind: 'static-route'; route: string }
  | null;

function getNormalizedRoutePathFromLocation(): { path: string; isHashMode: boolean } {
  if (typeof window === 'undefined') {
    return { path: '/', isHashMode: false };
  }
  const hash = window.location.hash || '';
  if (hash.startsWith('#/')) {
    const rawHash = hash.slice(1);
    const qIdx = rawHash.indexOf('?');
    return {
      path: qIdx >= 0 ? rawHash.slice(0, qIdx) : rawHash,
      isHashMode: true,
    };
  }
  return {
    path: window.location.pathname || '/',
    isHashMode: false,
  };
}

function parseLocationTarget(): ParsedLocationTarget {
  if (typeof window === 'undefined') return null;
  const { path } = getNormalizedRoutePathFromLocation();
  const pathParts = path.split('/').filter(Boolean);
  const urlParams = new URLSearchParams(window.location.search);
  const queryShortId = urlParams.get('shortId');

  if (pathParts.length === 2 && pathParts[0] === 'user' && pathParts[1]) {
    try {
      const userId = decodeURIComponent(pathParts[1]).trim();
      if (userId) {
        return { kind: 'user-profile', userId };
      }
    } catch {
      const userId = pathParts[1].trim();
      if (userId) {
        return { kind: 'user-profile', userId };
      }
    }
  }

  let targetShortId: string | null = null;
  if (pathParts.length === 2 && /^\d{6}$/.test(pathParts[1])) {
    targetShortId = pathParts[1];
  } else if (pathParts.length === 1 && /^\d{6}$/.test(pathParts[0])) {
    targetShortId = pathParts[0];
  } else if (queryShortId && /^\d{6}$/.test(queryShortId)) {
    targetShortId = queryShortId;
  }

  if (targetShortId) {
    return { kind: 'short-post', shortId: targetShortId };
  }

  if (pathParts.length === 1) {
    const single = pathParts[0];
    if (
      single === 'bookshelf' ||
      single === 'messages' ||
      single === 'customer-service' ||
      single === 'profile' ||
      single === 'settings' ||
      single === 'admin' ||
      single === 'terms' ||
      single === 'privacy'
    ) {
      return { kind: 'static-route', route: single };
    }
  }

  return null;
}

function resolveUrlPathForSnapshot(snapshot: AppNavSnapshot): string | null {
  const STATIC_ROUTE_TO_PATH: Record<string, string> = {
    home: '/',
    login: '/',
    register: '/',
    bookshelf: '/bookshelf',
    messages: '/messages',
    'customer-service': '/customer-service',
    profile: '/profile',
    admin: '/admin',
    settings: '/settings',
    terms: '/terms',
    privacy: '/privacy',
  };

  let routePath: string | null = null;
  if (snapshot.route === 'author-profile' && snapshot.selectedAuthorId) {
    routePath = `/user/${encodeURIComponent(snapshot.selectedAuthorId)}`;
  } else if (Object.prototype.hasOwnProperty.call(STATIC_ROUTE_TO_PATH, snapshot.route)) {
    routePath = STATIC_ROUTE_TO_PATH[snapshot.route];
  }

  if (!routePath) return null;

  if (typeof window !== 'undefined') {
    const useHashPrefix =
      window.location.hash.startsWith('#/') || window.location.protocol === 'file:';
    if (useHashPrefix) {
      return `${window.location.pathname || '/'}#${routePath}`;
    }
  }
  return routePath;
}

export default function App() {
  const initialCachedUser = React.useMemo<AppUser | null>(() => {
    try {
      const stored = safeLocalStorage.getItem('secret_reading_offline_user');
      if (!stored) return null;
      const parsed = JSON.parse(stored) as AppUser;
      if (extractBanStatusFromRecord(parsed).isBanned || isDeactivatedRecord(parsed)) {
        safeLocalStorage.removeItem('secret_reading_offline_user');
        return null;
      }
      return applyMinorComplianceToUser(parsed);
    } catch {
      return null;
    }
  }, []);

  const localCacheRef = React.useRef<AppLocalSnapshotCache>({
    userProfiles:
      initialCachedUser && initialCachedUser.uid
        ? { [initialCachedUser.uid]: initialCachedUser }
        : {},
    notificationsByUid: {},
    notifiedIds: new Set<string>(),
  });

  const queryCacheRef = React.useRef<Record<string, QueryCacheEntry<any>>>(
    initialCachedUser && initialCachedUser.uid
      ? {
          [`user_profile_${initialCachedUser.uid}`]: {
            conditionsSig: stableSerialize({
              table: 'users',
              uid: initialCachedUser.uid,
            }),
            data: initialCachedUser,
            cachedAt: Date.now(),
            expiresAt: Date.now() + 5 * 60 * 1000,
          },
        }
      : {}
  );

  const [user, setUser] = useState<AppUser | null>(() => {
    const uid = initialCachedUser?.uid;
    if (uid && localCacheRef.current.userProfiles[uid]) {
      return localCacheRef.current.userProfiles[uid];
    }
    return initialCachedUser;
  });
  const [authUser, setAuthUser] = useState<SupabaseAuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(() => !initialCachedUser);
  const [profileLoading, setProfileLoading] = useState(false);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [banNotice, setBanNotice] = useState<AuthBanNotice | null>(null);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const initialLocationTarget = React.useMemo<ParsedLocationTarget>(() => parseLocationTarget(), []);
  const [route, setRoute] = useState<string>(() => {
    if (initialLocationTarget?.kind === 'user-profile') return 'author-profile';
    if (initialLocationTarget?.kind === 'static-route') return initialLocationTarget.route;
    return 'home';
  }); // 'home', 'login', 'register', 'write', 'profile', 'admin', 'settings', 'post-detail', 'bookshelf', 'messages', 'author-profile'
  const [selectedPostId, setSelectedPostId] = useState<string | null>(null);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [activeMessageUserId, setActiveMessageUserId] = useState<string | null>(null);
  const [selectedAuthorId, setSelectedAuthorId] = useState<string | null>(() =>
    initialLocationTarget?.kind === 'user-profile' ? initialLocationTarget.userId : null
  );
  const [prevRoute, setPrevRoute] = useState<string>('home');
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [isBossMode, setIsBossMode] = useState(false);
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const [showChangelogModal, setShowChangelogModal] = useState(false);
  const [activePostMeta, setActivePostMeta] = useState<{ id: string; isR18?: boolean } | null>(null);
  const [settingsInitialSection, setSettingsInitialSection] = useState<SettingsSectionKey>('basic');

  const openSettingsAtSection = React.useCallback((section: SettingsSectionKey = 'basic') => {
    setSettingsInitialSection(section);
    setRoute('settings');
  }, []);

  const [subscriptionsPaused, setSubscriptionsPaused] = useState<boolean>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false
  );
  const [subscriptionEpoch, setSubscriptionEpoch] = useState(0);
  const connectionManagerRef = React.useRef<{
    isPaused: boolean;
    retryCount: number;
    reconnectTimer: ReturnType<typeof setTimeout> | null;
  }>({
    isPaused: typeof navigator !== 'undefined' && navigator.onLine === false,
    retryCount: 0,
    reconnectTimer: null,
  });

  const routeHistoryRef = React.useRef<AppNavSnapshot[]>([]);
  const isHandlingPopStateRef = React.useRef(false);
  const hasInitializedHistoryRef = React.useRef(false);
  const replaceNextSyncRef = React.useRef(false);
  const pushedHistoryCountRef = React.useRef(0);
  const historyBackTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentSnapshotRef = React.useRef<AppNavSnapshot>({
    route:
      initialLocationTarget?.kind === 'user-profile'
        ? 'author-profile'
        : initialLocationTarget?.kind === 'static-route'
          ? initialLocationTarget.route
          : 'home',
    selectedPostId: null,
    selectedAuthorId:
      initialLocationTarget?.kind === 'user-profile' ? initialLocationTarget.userId : null,
    editingPostId: null,
    activeMessageUserId: null,
  });
  const currentUrlRef = React.useRef<string>(
    typeof window !== 'undefined'
      ? `${window.location.pathname || '/'}${window.location.search || ''}${window.location.hash.startsWith('#/') ? window.location.hash : ''}`
      : '/'
  );
  const lastBackPressAtRef = React.useRef(0);
  const activeAuthUidRef = React.useRef<string | null>(initialCachedUser?.uid || null);

  const runCachedQuery = React.useCallback(
    async <T,>(
      cacheKey: string,
      conditions: Record<string, unknown>,
      fetcher: () => Promise<T>,
      options?: { ttlMs?: number; forceRefresh?: boolean }
    ): Promise<T> => {
      const ttlMs = options?.ttlMs ?? 3 * 60 * 1000;
      const conditionsSig = stableSerialize(conditions);
      const existing = queryCacheRef.current[cacheKey];

      if (
        !options?.forceRefresh &&
        existing &&
        existing.conditionsSig === conditionsSig &&
        existing.expiresAt > Date.now()
      ) {
        return existing.data as T;
      }

      const data = await fetcher();
      queryCacheRef.current[cacheKey] = {
        conditionsSig,
        data,
        cachedAt: Date.now(),
        expiresAt: Date.now() + ttlMs,
      };
      return data;
    },
    []
  );

  const resetConnectionManager = React.useCallback(() => {
    const mgr = connectionManagerRef.current;
    if (mgr.reconnectTimer) {
      clearTimeout(mgr.reconnectTimer);
      mgr.reconnectTimer = null;
    }
    mgr.retryCount = 0;
    mgr.isPaused = false;
    setSubscriptionsPaused(false);
  }, []);

  const pauseAndScheduleReconnect = React.useCallback((source: string, err?: unknown) => {
    const mgr = connectionManagerRef.current;
    mgr.isPaused = true;
    setSubscriptionsPaused(true);

    if (mgr.reconnectTimer) {
      clearTimeout(mgr.reconnectTimer);
      mgr.reconnectTimer = null;
    }

    const isQuotaErr = isSupabaseTransientOrRateLimitError(err);
    if (isQuotaErr) {
      markQuotaPaused(false);
    }

    // If browser is offline, pause until 'online' event fires instead of burning retries
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      console.warn(`[ConnectionManager] Browser offline (${source}); pausing Supabase sync until online.`);
      return;
    }

    const attempt = mgr.retryCount;
    const baseDelay = isQuotaErr ? 15000 : 2000;
    const maxDelay = isQuotaErr ? 120000 : 60000;
    const expDelay = Math.min(maxDelay, baseDelay * Math.pow(2, attempt));
    const jitter = Math.floor(Math.random() * 400);
    const delayMs = expDelay + jitter;

    mgr.retryCount = Math.min(attempt + 1, 8);
    console.warn(
      `[ConnectionManager] Paused Supabase sync after ${source} error; exponential backoff reconnect #${mgr.retryCount} in ${delayMs}ms.`
    );

    mgr.reconnectTimer = setTimeout(() => {
      mgr.reconnectTimer = null;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }
      mgr.isPaused = false;
      setSubscriptionsPaused(false);
      setSubscriptionEpoch((n) => n + 1);
    }, delayMs);
  }, []);

  // Monitor browser online/offline transitions to pause & recover Supabase Realtime subscriptions cleanly
  useEffect(() => {
    const handleOnline = () => {
      const mgr = connectionManagerRef.current;
      if (mgr.reconnectTimer) {
        clearTimeout(mgr.reconnectTimer);
        mgr.reconnectTimer = null;
      }
      mgr.retryCount = 0;
      if (mgr.isPaused) {
        mgr.isPaused = false;
        setSubscriptionsPaused(false);
        setSubscriptionEpoch((n) => n + 1);
      }
    };

    const handleOffline = () => {
      const mgr = connectionManagerRef.current;
      mgr.isPaused = true;
      if (mgr.reconnectTimer) {
        clearTimeout(mgr.reconnectTimer);
        mgr.reconnectTimer = null;
      }
      setSubscriptionsPaused(true);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (connectionManagerRef.current.reconnectTimer) {
        clearTimeout(connectionManagerRef.current.reconnectTimer);
        connectionManagerRef.current.reconnectTimer = null;
      }
    };
  }, []);

  // Global Boss Key (老板键/防窥模式) hotkey listener (Alt + Shift + P)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && (e.key === 'P' || e.key === 'p')) {
        e.preventDefault();
        setIsBossMode(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const [notifications, setNotifications] = useState<Notification[]>(() => {
    const uid = initialCachedUser?.uid;
    return uid && localCacheRef.current.notificationsByUid[uid]
      ? localCacheRef.current.notificationsByUid[uid]
      : [];
  });
  const [showNotifications, setShowNotifications] = useState(false);

  const routeRef = React.useRef(route);
  routeRef.current = route;
  const selectedAuthorIdRef = React.useRef(selectedAuthorId);
  selectedAuthorIdRef.current = selectedAuthorId;
  const userRef = React.useRef(user);
  userRef.current = user;
  const authUserRef = React.useRef(authUser);
  authUserRef.current = authUser;
  const isFocusModeRef = React.useRef(isFocusMode);
  isFocusModeRef.current = isFocusMode;
  const isPasswordRecoveryRef = React.useRef(isPasswordRecovery);
  isPasswordRecoveryRef.current = isPasswordRecovery;

  // Sync user state changes to local storage, localCacheRef & queryCacheRef for offline & instant reload retrieval
  useEffect(() => {
    if (user) {
      safeLocalStorage.setItem('secret_reading_offline_user', JSON.stringify(user));
      if (user.uid) {
        localCacheRef.current.userProfiles[user.uid] = user;
        queryCacheRef.current[`user_profile_${user.uid}`] = {
          conditionsSig: stableSerialize({ table: 'users', uid: user.uid }),
          data: user,
          cachedAt: Date.now(),
          expiresAt: Date.now() + 5 * 60 * 1000,
        };
      }
    } else {
      safeLocalStorage.removeItem('secret_reading_offline_user');
    }
  }, [user]);

  // Enforce minor R18 protection lock whenever hydrated user profile belongs to a minor
  useEffect(() => {
    if (!user || !isMinorFromBirthday(user.birthday)) return;
    if (!getAutoBlurR18()) {
      setAutoBlurR18(true);
    }
    if (user.filterR18 !== true || user.autoBlurR18 !== true) {
      setUser((prev) => (prev ? applyMinorComplianceToUser(prev) : prev));
    }
  }, [user?.uid, user?.birthday, user?.filterR18, user?.autoBlurR18]);

  // Keep user state in sync when Onboarding, Settings, or Profile updates the profile row
  useEffect(() => {
    const handleUserUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ uid?: string; patch?: Partial<AppUser> }>).detail;
      if (!detail || !detail.uid || !detail.patch) return;
      setUser((prev) => {
        if (!prev || prev.uid !== detail.uid) return prev;
        const merged = applyMinorComplianceToUser({ ...prev, ...detail.patch });
        if (isDeactivatedRecord(merged)) return null;
        if (typeof merged.autoBlurR18 === 'boolean' && getAutoBlurR18() !== merged.autoBlurR18) {
          setAutoBlurR18(merged.autoBlurR18);
        }
        if (merged.uid) {
          localCacheRef.current.userProfiles[merged.uid] = merged;
          queryCacheRef.current[`user_profile_${merged.uid}`] = {
            conditionsSig: stableSerialize({ table: 'users', uid: merged.uid }),
            data: merged,
            cachedAt: Date.now(),
            expiresAt: Date.now() + 5 * 60 * 1000,
          };
        }
        return merged;
      });
    };
    window.addEventListener('yuhengge:user-updated', handleUserUpdated);
    return () => {
      window.removeEventListener('yuhengge:user-updated', handleUserUpdated);
    };
  }, []);

  useEffect(() => {
    if (route !== 'post-detail') {
      setIsFocusMode(false);
    }
  }, [route]);

  const dispatchSystemOrToastNotification = React.useCallback((notif: Notification) => {
    if (localCacheRef.current.notifiedIds.has(notif.id)) return;
    localCacheRef.current.notifiedIds.add(notif.id);
    const diffMs = Date.now() - new Date(notif.createdAt).getTime();
    if (notif.read || diffMs >= 15000) return;

    const title = notif.title || '您有新的消息';
    const body = notif.body || '';
    const icon = notif.senderAvatar || '/pwa-192x192.png';
    const env = detectPlatformEnvironment();

    if (env.isNativeApp) {
      showAppToast(`${title}${body ? `：${body}` : ''}`, 'info');
      return;
    }

    if (typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted') {
      try {
        new window.Notification(title, { body, icon });
      } catch {
        if ('serviceWorker' in navigator) {
          navigator.serviceWorker.ready
            .then((reg) => reg.showNotification(title, { body, icon }))
            .catch(() => {});
        }
      }
    }
  }, []);

  // 1.2. Initial fetch + lightweight Supabase Realtime subscription ONLY for `notifications`
  useEffect(() => {
    const uid = user?.uid;
    if (!uid) {
      setNotifications([]);
      return;
    }

    const cachedNotifs = localCacheRef.current.notificationsByUid[uid];
    if (cachedNotifs) {
      setNotifications((prev) => (isDeepEqual(prev, cachedNotifs) ? prev : cachedNotifs));
    }

    if (subscriptionsPaused) {
      return;
    }

    let disposed = false;

    const syncNotifications = async () => {
      try {
        const nextList = await supabaseDb.getUserNotifications(uid, 50);
        if (disposed) return;
        connectionManagerRef.current.retryCount = 0;

        const cachedList = localCacheRef.current.notificationsByUid[uid];
        if (!cachedList || !isDeepEqual(cachedList, nextList)) {
          localCacheRef.current.notificationsByUid[uid] = nextList;
          queryCacheRef.current[`notifications_${uid}`] = {
            conditionsSig: stableSerialize({ table: 'notifications', recipientId: uid, limit: 50 }),
            data: nextList,
            cachedAt: Date.now(),
            expiresAt: Date.now() + 2 * 60 * 1000,
          };
          setNotifications(nextList);
        }
        nextList.forEach((n) => localCacheRef.current.notifiedIds.add(n.id));
      } catch (err) {
        if (disposed) return;
        if (isBackendNetworkOrTransientError(err)) {
          pauseAndScheduleReconnect('notifications', err);
        } else {
          console.error('Loading notifications failed:', err);
        }
      }
    };

    void syncNotifications();

    const channel = supabase
      .channel(`notifications:${uid}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `recipient_id=eq.${uid}`,
        },
        (payload) => {
          if (disposed) return;
          if (payload.eventType === 'INSERT' && payload.new) {
            const incoming = supabaseDb.mapNotificationRowFromRealtime(payload.new as Record<string, any>);
            dispatchSystemOrToastNotification(incoming);
            setNotifications((prev) => {
              const filtered = prev.filter((n) => n.id !== incoming.id);
              const nextList = [incoming, ...filtered].slice(0, 50);
              localCacheRef.current.notificationsByUid[uid] = nextList;
              return nextList;
            });
          } else if (payload.eventType === 'UPDATE' && payload.new) {
            const updated = supabaseDb.mapNotificationRowFromRealtime(payload.new as Record<string, any>);
            setNotifications((prev) => {
              const nextList = prev.map((n) => (n.id === updated.id ? updated : n));
              localCacheRef.current.notificationsByUid[uid] = nextList;
              return nextList;
            });
          } else if (payload.eventType === 'DELETE' && payload.old) {
            const removedId = String((payload.old as Record<string, any>).id || '');
            if (!removedId) return;
            setNotifications((prev) => {
              const nextList = prev.filter((n) => n.id !== removedId);
              localCacheRef.current.notificationsByUid[uid] = nextList;
              return nextList;
            });
          }
        }
      )
      .subscribe((status) => {
        if (disposed) return;
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          pauseAndScheduleReconnect('notifications_realtime', new Error(`Realtime status: ${status}`));
        }
      });

    return () => {
      disposed = true;
      void supabase.removeChannel(channel);
    };
  }, [user?.uid, subscriptionsPaused, subscriptionEpoch, pauseAndScheduleReconnect, dispatchSystemOrToastNotification]);

  const handleMarkAsRead = async (notifId: string) => {
    try {
      setNotifications((prev) => {
        const next = prev.map((n) => (n.id === notifId ? { ...n, read: true } : n));
        if (user?.uid) localCacheRef.current.notificationsByUid[user.uid] = next;
        return next;
      });
      await supabaseDb.markNotificationRead(notifId);
    } catch (err) {
      console.error("Failed to mark notification as read:", err);
    }
  };

  const handleMarkAllAsRead = async () => {
    try {
      const unreadList = notifications.filter(n => !n.read);
      if (unreadList.length === 0) return;

      setNotifications((prev) => {
        const next = prev.map((n) => ({ ...n, read: true }));
        if (user?.uid) localCacheRef.current.notificationsByUid[user.uid] = next;
        return next;
      });
      await supabaseDb.markNotificationsReadRpc(unreadList.map((n) => n.id));
    } catch (err) {
      console.error("Failed to mark all as read:", err);
    }
  };

  const handleDeleteNotification = async (notifId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      setNotifications((prev) => {
        const next = prev.filter((n) => n.id !== notifId);
        if (user?.uid) localCacheRef.current.notificationsByUid[user.uid] = next;
        return next;
      });
      await supabaseDb.deleteNotification(notifId);
    } catch (err) {
      console.error("Failed to delete notification:", err);
    }
  };

  // Fail-safe timeout to unblock app loading screen if Supabase Auth or DB is slow or stuck
  useEffect(() => {
    const safetyTimer = setTimeout(() => {
      if (authLoading || profileLoading) {
        console.warn("[Loading Safety Net] Forcibly resolving initial loading screen after timeout.");
        setAuthLoading(false);
        setProfileLoading(false);
      }
    }, 5000);

    return () => clearTimeout(safetyTimer);
  }, [authLoading, profileLoading]);

  // 1. Handle OAuth / Email Recovery callbacks (web redirect / popup closer / Capacitor deep link) & Supabase Auth session
  useEffect(() => {
    let disposed = false;
    let deepLinkHandle: { remove: () => Promise<void> } | null = null;

    const applyAuthUser = (nextAuthUser: SupabaseAuthUser | null) => {
      if (disposed) return;
      const nextUid = nextAuthUser?.id || null;
      if (activeAuthUidRef.current && activeAuthUidRef.current !== nextUid) {
        // Account switched or signed out: purge caches & pending debounced writes to prevent cross-account residue
        pendingSafeModeRef.current = null;
        debouncedSyncSafeMode.cancel();
        resetConnectionManager();
        clearClientDataCache();
        localCacheRef.current = {
          userProfiles: {},
          notificationsByUid: {},
          notifiedIds: new Set<string>(),
        };
        queryCacheRef.current = {};
        setNotifications([]);
      }
      activeAuthUidRef.current = nextUid;
      setAuthUser(nextAuthUser);

      if (!nextAuthUser) {
        setUser(null);
        setIsPasswordRecovery(false);
        const target = parseLocationTarget();
        if (target?.kind === 'short-post') {
          setRoute('post-detail');
        } else if (target?.kind === 'static-route' && (target.route === 'terms' || target.route === 'privacy')) {
          setRoute(target.route);
        } else if (target?.kind === 'user-profile') {
          safeSessionStorage.setItem('pending_redirect_user_id', target.userId);
          setRoute('login');
        } else if (routeRef.current === 'author-profile' && selectedAuthorIdRef.current) {
          safeSessionStorage.setItem('pending_redirect_user_id', selectedAuthorIdRef.current);
          setRoute('login');
        } else if (
          routeRef.current !== 'register' &&
          routeRef.current !== 'terms' &&
          routeRef.current !== 'privacy'
        ) {
          setRoute('login');
        }
        setAuthLoading(false);
        setProfileLoading(false);
        setBackendError(null);
      } else {
        // Hydrate ONLY from non-banned cache when NOT actively sitting inside Login/Register flow
        const nextEmail = (nextAuthUser.email || '').toLowerCase().trim();
        const sameEmailExisting =
          userRef.current &&
          nextEmail &&
          (userRef.current.email || '').toLowerCase().trim() === nextEmail
            ? userRef.current
            : null;
        const profileQueryEntry = queryCacheRef.current[`user_profile_${nextAuthUser.id}`];
        const queryCachedProfile =
          profileQueryEntry && profileQueryEntry.expiresAt > Date.now()
            ? (profileQueryEntry.data as AppUser)
            : null;
        const cachedUser =
          localCacheRef.current.userProfiles[nextAuthUser.id] ||
          queryCachedProfile ||
          sameEmailExisting;

        if (cachedUser) {
          const cachedBan = extractBanStatusFromRecord(cachedUser);
          if (cachedBan.isBanned || isDeactivatedRecord(cachedUser)) {
            void forceSignOutAndClearLocalSession();
            pendingSafeModeRef.current = null;
            debouncedSyncSafeMode.cancel();
            resetConnectionManager();
            clearClientDataCache();
            localCacheRef.current = {
              userProfiles: {},
              notificationsByUid: {},
              notifiedIds: new Set<string>(),
            };
            queryCacheRef.current = {};
            setNotifications([]);
            activeAuthUidRef.current = null;
            setAuthUser(null);
            setUser(null);
            setIsPasswordRecovery(false);
            setProfileLoading(false);
            setAuthLoading(false);
            if (cachedBan.isBanned) {
              setBanNotice({
                message: buildBannedMessage(
                  '该账号或其关联邮箱已被封禁，无法登录',
                  cachedBan.reason,
                  cachedBan.bannedUntil
                ),
                reason: cachedBan.reason || undefined,
                bannedUntil: cachedBan.bannedUntil ?? null,
                email: cachedUser.email || nextEmail || undefined,
              });
            } else {
              setBanNotice(null);
            }
            setRoute('login');
            return;
          }
        }

        const isOnAuthRoute = routeRef.current === 'login' || routeRef.current === 'register';

        if (cachedUser && !isOnAuthRoute) {
          const compliantCachedUser = applyMinorComplianceToUser(cachedUser);
          localCacheRef.current.userProfiles[nextAuthUser.id] = compliantCachedUser;
          localCacheRef.current.userProfiles[compliantCachedUser.uid] = compliantCachedUser;
          setUser((prev) => (prev && isDeepEqual(prev, compliantCachedUser) ? prev : compliantCachedUser));
          setProfileLoading(false);
          setAuthLoading(false);
        } else if (!isOnAuthRoute) {
          // Cold start / OAuth redirect: keep user null & show loading until live ban check + profile claim succeeds
          setProfileLoading(true);
        }
      }
    };

    const bootstrapSession = async () => {
      try {
        try {
          if (Capacitor.isNativePlatform()) {
            const launch = await CapacitorApp.getLaunchUrl().catch(() => null);
            const launchUrl = launch?.url || '';
            if (launchUrl && /[?&#]type=recovery(?:&|$)/i.test(launchUrl)) {
              setIsPasswordRecovery(true);
            }
            if (
              launchUrl &&
              (launchUrl.startsWith(NATIVE_OAUTH_REDIRECT_URL) ||
                launchUrl.includes('auth-callback'))
            ) {
              await Browser.close().catch(() => {});
              await exchangeOAuthCallbackUrl(launchUrl).catch((oauthErr) => {
                console.warn('Cold-start native OAuth exchange failed:', oauthErr);
              });
            }
          }
        } catch {
          // ignore non-native environments
        }

        const href = window.location.href;
        if (/[?&#]type=recovery(?:&|$)/i.test(href)) {
          setIsPasswordRecovery(true);
        }

        const currentUrl = new URL(href);
        const searchParams = currentUrl.searchParams;
        const hashParams = new URLSearchParams(
          currentUrl.hash && currentUrl.hash.startsWith('#') ? currentUrl.hash.slice(1) : ''
        );

        const hasOAuthParams =
          searchParams.has('code') ||
          searchParams.has('error') ||
          searchParams.has('error_description') ||
          hashParams.has('access_token') ||
          hashParams.has('error') ||
          hashParams.has('error_description');

        if (hasOAuthParams) {
          const urlErrorRaw =
            searchParams.get('error_description') ||
            searchParams.get('error') ||
            hashParams.get('error_description') ||
            hashParams.get('error');

          if (urlErrorRaw) {
            let decodedErr = urlErrorRaw;
            try {
              decodedErr = decodeURIComponent(urlErrorRaw);
            } catch {
              // keep raw message
            }
            console.error('OAuth 登录错误详情:', {
              error: searchParams.get('error') || hashParams.get('error'),
              error_description: decodedErr,
              callbackUrl: window.location.origin + window.location.pathname,
            });
            showAppToast(decodedErr || '第三方授权未能完成，请重试', 'error');
          } else {
            try {
              await exchangeOAuthCallbackUrl(href);
            } catch (oauthErr) {
              console.error('OAuth 登录错误详情:', oauthErr);
              showAppToast('第三方授权校验失败，请重试', 'error');
            }
          }

          try {
            const cleanUrl = new URL(window.location.href.split('#')[0]);
            for (const key of ['code', 'state', 'error', 'error_code', 'error_description']) {
              cleanUrl.searchParams.delete(key);
            }
            window.history.replaceState(
              window.history.state,
              '',
              `${cleanUrl.pathname || '/'}${cleanUrl.search}`
            );
          } catch {
            // ignore
          }
        }

        const { data } = await supabase.auth.getSession();
        applyAuthUser(data.session?.user ?? null);
      } catch (err) {
        console.warn('Supabase session bootstrap failed:', err);
        setAuthLoading(false);
      }
    };

    void bootstrapSession();

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (isOtpRecoveryFlowInProgress()) {
        return;
      }
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      } else if (event === 'SIGNED_OUT') {
        setIsPasswordRecovery(false);
      }
      applyAuthUser(session?.user ?? null);
    });

    // Listen to Capacitor Android deep-link OAuth & email callbacks (com.secret.reading://auth-callback)
    try {
      if (Capacitor.isNativePlatform()) {
        CapacitorApp.addListener('appUrlOpen', async (event) => {
          const incomingUrl = event?.url || '';
          if (incomingUrl && /[?&#]type=recovery(?:&|$)/i.test(incomingUrl)) {
            setIsPasswordRecovery(true);
          }
          if (
            incomingUrl.startsWith(NATIVE_OAUTH_REDIRECT_URL) ||
            incomingUrl.includes('auth-callback')
          ) {
            await Browser.close().catch(() => {});
            try {
              const session = await exchangeOAuthCallbackUrl(incomingUrl);
              if (session?.user) {
                applyAuthUser(session.user);
              }
            } catch (err) {
              console.error('Native OAuth deep-link exchange failed:', err);
              showAppToast('账号回调解析失败，请重试。', 'error');
            }
          }
        })
          .then((handle) => {
            if (disposed) {
              void handle.remove();
            } else {
              deepLinkHandle = handle;
            }
          })
          .catch(() => {});
      }
    } catch {
      // ignore non-native environments
    }

    return () => {
      disposed = true;
      authListener.subscription.unsubscribe();
      if (deepLinkHandle) {
        void deepLinkHandle.remove();
      }
    };
  }, [resetConnectionManager]);

  // 1.1. Dual-dimension ban check + claim/create PostgreSQL profile (always fresh on auth sync)
  useEffect(() => {
    const uid = authUser?.id;
    if (!uid || subscriptionsPaused) {
      return;
    }

    let disposed = false;

    const fetchOrClaimProfile = async () => {
      try {
        const rawUser = await runCachedQuery(
          `user_profile_${uid}`,
          { table: 'users', uid },
          async () => await verifyAndClaimAuthenticatedProfile(authUser),
          { ttlMs: 5 * 60 * 1000, forceRefresh: true }
        );
        if (disposed) return;

        if (isDeactivatedRecord(rawUser)) {
          void forceSignOutAndClearLocalSession();
          pendingSafeModeRef.current = null;
          debouncedSyncSafeMode.cancel();
          resetConnectionManager();
          clearClientDataCache();
          localCacheRef.current = {
            userProfiles: {},
            notificationsByUid: {},
            notifiedIds: new Set<string>(),
          };
          queryCacheRef.current = {};
          setNotifications([]);
          activeAuthUidRef.current = null;
          setUser(null);
          setAuthUser(null);
          setIsPasswordRecovery(false);
          setProfileLoading(false);
          setAuthLoading(false);
          setBackendError(null);
          setBanNotice(null);
          replaceNextSyncRef.current = true;
          setRoute('login');
          showAppToast('该账号已永久注销，无法再继续使用，如需访问请注册新账号。', 'warning');
          return;
        }

        const nextUser = applyMinorComplianceToUser(rawUser);

        connectionManagerRef.current.retryCount = 0;
        setBanNotice(null);

        const cachedProfile =
          localCacheRef.current.userProfiles[nextUser.uid] ||
          localCacheRef.current.userProfiles[uid];
        if (
          typeof nextUser.autoBlurR18 === 'boolean' &&
          cachedProfile?.autoBlurR18 !== nextUser.autoBlurR18 &&
          getAutoBlurR18() !== nextUser.autoBlurR18
        ) {
          setAutoBlurR18(nextUser.autoBlurR18);
        }

        if (!cachedProfile || !isDeepEqual(cachedProfile, nextUser)) {
          localCacheRef.current.userProfiles[uid] = nextUser;
          localCacheRef.current.userProfiles[nextUser.uid] = nextUser;
          setUser(nextUser);
        }

        // Skip auto-navigation if user is actively setting a new password in recovery mode
        if (!isPasswordRecoveryRef.current) {
          const postOAuthSettingsSection = safeSessionStorage.getItem('yuhengge_post_oauth_settings_section');
          const pendingShortId = safeSessionStorage.getItem('pending_redirect_short_id');
          const pendingUserId = safeSessionStorage.getItem('pending_redirect_user_id');
          if (postOAuthSettingsSection) {
            safeSessionStorage.removeItem('yuhengge_post_oauth_settings_section');
            setSettingsInitialSection(
              postOAuthSettingsSection === 'security' ? 'security' : 'basic'
            );
            setRoute('settings');
            showAppToast('第三方身份关联状态已同步更新。', 'success');
          } else if (pendingShortId && /^\d{6}$/.test(pendingShortId)) {
            safeSessionStorage.removeItem('pending_redirect_short_id');
            runCachedQuery(
              `post_shortId_${pendingShortId}`,
              { table: 'posts', shortId: pendingShortId },
              async () => await supabaseDb.getPostIdByShortId(pendingShortId),
              { ttlMs: 5 * 60 * 1000 }
            )
              .then((matchedPostId) => {
                if (matchedPostId) {
                  setSelectedPostId(matchedPostId);
                  setRoute('post-detail');
                } else {
                  setRoute('home');
                }
              })
              .catch(() => {
                setRoute('home');
              });
          } else if (pendingUserId) {
            safeSessionStorage.removeItem('pending_redirect_user_id');
            setSelectedAuthorId(pendingUserId);
            setRoute('author-profile');
          } else if (routeRef.current === 'login' || routeRef.current === 'register') {
            setRoute('home');
          }
        }

        setProfileLoading(false);
        setAuthLoading(false);
        setBackendError(null);
      } catch (err: any) {
        if (disposed) return;
        setProfileLoading(false);
        setAuthLoading(false);

        if (err instanceof BannedAccountError) {
          pendingSafeModeRef.current = null;
          debouncedSyncSafeMode.cancel();
          resetConnectionManager();
          clearClientDataCache();
          localCacheRef.current = {
            userProfiles: {},
            notificationsByUid: {},
            notifiedIds: new Set<string>(),
          };
          queryCacheRef.current = {};
          setNotifications([]);
          activeAuthUidRef.current = null;
          setUser(null);
          setAuthUser(null);
          setIsPasswordRecovery(false);
          setBackendError(null);
          setBanNotice({
            message: err.message,
            reason: err.reason || undefined,
            bannedUntil: err.bannedUntil ?? null,
            email: err.email || authUser?.email || undefined,
          });
          setRoute('login');
          return;
        }

        if (isBackendNetworkOrTransientError(err)) {
          pauseAndScheduleReconnect('user_profile', err);
          if (localCacheRef.current.userProfiles[uid] || userRef.current?.uid === uid) {
            return;
          }
        } else {
          console.error('Claiming/loading user profile failed:', err);
        }
        setBackendError(err?.message || String(err));
      }
    };

    void fetchOrClaimProfile();

    return () => {
      disposed = true;
    };
  }, [authUser, subscriptionsPaused, subscriptionEpoch, pauseAndScheduleReconnect, resetConnectionManager, runCachedQuery]);

  // Keep active session blocked immediately if user profile ever switches into active ban
  useEffect(() => {
    if (!user) return;
    const liveBan = extractBanStatusFromRecord(user);
    if (!liveBan.isBanned) return;

    void forceSignOutAndClearLocalSession();
    pendingSafeModeRef.current = null;
    debouncedSyncSafeMode.cancel();
    resetConnectionManager();
    clearClientDataCache();
    localCacheRef.current = {
      userProfiles: {},
      notificationsByUid: {},
      notifiedIds: new Set<string>(),
    };
    queryCacheRef.current = {};
    setNotifications([]);
    activeAuthUidRef.current = null;
    setUser(null);
    setAuthUser(null);
    setIsPasswordRecovery(false);
    setBanNotice({
      message: buildBannedMessage(
        '您的账号或其关联邮箱当前处于封禁状态，已强制退出登录',
        liveBan.reason,
        liveBan.bannedUntil
      ),
      reason: liveBan.reason || undefined,
      bannedUntil: liveBan.bannedUntil ?? null,
      email: user.email || undefined,
    });
    replaceNextSyncRef.current = true;
    setRoute('login');
  }, [user, resetConnectionManager]);

  const applyNavSnapshot = React.useCallback((snapshot: AppNavSnapshot) => {
    setSelectedPostId(snapshot.selectedPostId ?? null);
    setSelectedAuthorId(snapshot.selectedAuthorId ?? null);
    setEditingPostId(snapshot.editingPostId ?? null);
    setActiveMessageUserId(snapshot.activeMessageUserId ?? null);
    setRoute(snapshot.route);
  }, []);

  const getFallbackParentRoute = React.useCallback(
    (currentRoute: string, explicitFallback?: string): string => {
      if (currentRoute === 'register') return 'login';
      if (explicitFallback) return explicitFallback;
      return authUserRef.current ? 'home' : 'login';
    },
    []
  );

  const handleNavigateBack = React.useCallback(
    (explicitFallback?: string) => {
      if (historyBackTimerRef.current) {
        clearTimeout(historyBackTimerRef.current);
        historyBackTimerRef.current = null;
      }

      const stack = routeHistoryRef.current;
      if (stack.length > 1) {
        const targetSnapshot = stack[stack.length - 2];

        if (pushedHistoryCountRef.current > 0) {
          pushedHistoryCountRef.current = Math.max(0, pushedHistoryCountRef.current - 1);
          try {
            window.history.back();
            // Failsafe if a sandboxed iframe suppresses popstate on history.back()
            historyBackTimerRef.current = setTimeout(() => {
              historyBackTimerRef.current = null;
              if (routeHistoryRef.current.length > 1) {
                routeHistoryRef.current.pop();
                const fallbackTop =
                  routeHistoryRef.current[routeHistoryRef.current.length - 1] || targetSnapshot;
                isHandlingPopStateRef.current = true;
                applyNavSnapshot(fallbackTop);
              }
            }, 120);
            return;
          } catch {
            // Fall through to in-app stack pop
          }
        }

        stack.pop();
        isHandlingPopStateRef.current = true;
        applyNavSnapshot(targetSnapshot);
        return;
      }

      const fallbackRoute = getFallbackParentRoute(routeRef.current, explicitFallback);
      replaceNextSyncRef.current = true;
      applyNavSnapshot({
        route: fallbackRoute,
        selectedPostId: null,
        selectedAuthorId: null,
        editingPostId: null,
        activeMessageUserId: null,
      });
    },
    [applyNavSnapshot, getFallbackParentRoute]
  );

  // Listen to custom event for inner author/user profile routing
  useEffect(() => {
    const handleNavigateToAuthor = (e: Event) => {
      const authorId = (e as CustomEvent).detail;
      if (authorId) {
        setPrevRoute(routeRef.current);
        setSelectedAuthorId(authorId);
        setRoute('author-profile');
      }
    };
    window.addEventListener('navigate-to-author', handleNavigateToAuthor);
    return () => {
      window.removeEventListener('navigate-to-author', handleNavigateToAuthor);
    };
  }, []);

  // Handle URL route mapping on startup (e.g. /user/:userId, #/user/:userId, /authorName/123456 or ?shortId=123456)
  useEffect(() => {
    if (authLoading) return;

    const handleUrlRoute = async () => {
      const target = parseLocationTarget();
      if (!target) return;

      if (target.kind === 'short-post') {
        if (!authUser) {
          safeSessionStorage.setItem('pending_redirect_short_id', target.shortId);
          setRoute('login');
          return;
        }

        try {
          const matchedPostId = await runCachedQuery(
            `post_shortId_${target.shortId}`,
            { table: 'posts', shortId: target.shortId },
            async () => await supabaseDb.getPostIdByShortId(target.shortId),
            { ttlMs: 5 * 60 * 1000 }
          );
          if (matchedPostId) {
            setSelectedPostId(matchedPostId);
            setRoute('post-detail');
            safeSessionStorage.removeItem('pending_redirect_short_id');
          } else {
            console.warn("Post with shortId not found:", target.shortId);
          }
        } catch (err) {
          console.error("Failed to fetch post by shortId:", err);
        }
      } else if (target.kind === 'user-profile') {
        if (!authUser) {
          safeSessionStorage.setItem('pending_redirect_user_id', target.userId);
          setSelectedAuthorId(target.userId);
          setRoute('login');
          return;
        }
        safeSessionStorage.removeItem('pending_redirect_user_id');
        setSelectedAuthorId(target.userId);
        setRoute('author-profile');
      } else if (target.kind === 'static-route') {
        setRoute(target.route);
      }
    };
    void handleUrlRoute();
  }, [authLoading, authUser, runCachedQuery]);

  // Sync state changes with browser history and support step-by-step popstate navigation
  useEffect(() => {
    const currentSnapshot: AppNavSnapshot = {
      route,
      selectedPostId,
      selectedAuthorId,
      editingPostId,
      activeMessageUserId,
    };
    currentSnapshotRef.current = currentSnapshot;

    const stack = routeHistoryRef.current;
    const prevTop = stack[stack.length - 1];

    if (isHandlingPopStateRef.current) {
      isHandlingPopStateRef.current = false;
      // Align stack to the restored snapshot cleanly
      let matchedIdx = -1;
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (isSameNavSnapshot(stack[i], currentSnapshot)) {
          matchedIdx = i;
          break;
        }
      }
      if (matchedIdx >= 0) {
        routeHistoryRef.current = stack.slice(0, matchedIdx + 1);
      } else {
        stack.push(currentSnapshot);
      }
      return;
    }

    // Reset root history when transitioning across auth boundary (login/register -> home, or sign-out -> login)
    const enteringAuthenticatedRoot =
      Boolean(authUserRef.current) &&
      route === 'home' &&
      prevTop &&
      (prevTop.route === 'login' || prevTop.route === 'register');
    const signedOutToAuthRoot = !authUserRef.current && route === 'login' && prevTop && prevTop.route !== 'login' && prevTop.route !== 'register';

    if (enteringAuthenticatedRoot || signedOutToAuthRoot) {
      routeHistoryRef.current = [currentSnapshot];
      pushedHistoryCountRef.current = 0;
      replaceNextSyncRef.current = true;
    } else if (!isSameNavSnapshot(prevTop, currentSnapshot)) {
      stack.push(currentSnapshot);
      if (stack.length > 30) {
        stack.shift();
      }
    }

    try {
      const resolvedUrl = resolveUrlPathForSnapshot(currentSnapshot);
      const currentFullUrl = `${window.location.pathname || '/'}${window.location.search || ''}${window.location.hash.startsWith('#/') ? window.location.hash : ''}`;
      const targetPath = resolvedUrl ?? currentFullUrl;
      currentUrlRef.current = targetPath;

      if (!hasInitializedHistoryRef.current || replaceNextSyncRef.current) {
        hasInitializedHistoryRef.current = true;
        replaceNextSyncRef.current = false;
        window.history.replaceState(currentSnapshot, '', targetPath);
        return;
      }

      const existingState = window.history.state as Partial<AppNavSnapshot> | null;
      const isSameBrowserState =
        isSameNavSnapshot(existingState, currentSnapshot) &&
        (!resolvedUrl || currentFullUrl === resolvedUrl);

      if (!isSameBrowserState) {
        window.history.pushState(currentSnapshot, '', targetPath);
        pushedHistoryCountRef.current += 1;
      }
    } catch (e) {
      console.warn("History pushState is not supported or blocked in this environment:", e);
    }
  }, [route, selectedPostId, selectedAuthorId, editingPostId, activeMessageUserId]);

  useEffect(() => {
    const handlePopState = async (e: PopStateEvent) => {
      if (historyBackTimerRef.current) {
        clearTimeout(historyBackTimerRef.current);
        historyBackTimerRef.current = null;
      }

      // 1. Mobile browser back/swipe-back must close active modal / drawer / lightbox / focus mode first
      if (tryCloseTopOverlay()) {
        isHandlingPopStateRef.current = false;
        try {
          window.history.pushState(currentSnapshotRef.current, '', currentUrlRef.current || '/');
          pushedHistoryCountRef.current += 1;
        } catch {
          // ignore
        }
        return;
      }

      pushedHistoryCountRef.current = Math.max(0, pushedHistoryCountRef.current - 1);
      const state = e.state as Partial<AppNavSnapshot> | null;
      isHandlingPopStateRef.current = true;

      if (state && typeof state.route === 'string') {
        if ((state.route === 'login' || state.route === 'register') && authUserRef.current) {
          applyNavSnapshot({
            route: 'home',
            selectedPostId: null,
            selectedAuthorId: null,
            editingPostId: null,
            activeMessageUserId: null,
          });
          return;
        }
        applyNavSnapshot({
          route: state.route,
          selectedPostId: state.selectedPostId ?? null,
          selectedAuthorId: state.selectedAuthorId ?? null,
          editingPostId: state.editingPostId ?? null,
          activeMessageUserId: state.activeMessageUserId ?? null,
        });
        return;
      }

      const target = parseLocationTarget();
      if (target?.kind === 'user-profile') {
        if (!authUser) {
          safeSessionStorage.setItem('pending_redirect_user_id', target.userId);
          setSelectedAuthorId(target.userId);
          setRoute('login');
          return;
        }
        setSelectedAuthorId(target.userId);
        setRoute('author-profile');
        return;
      }

      if (target?.kind === 'static-route') {
        setRoute(target.route);
        return;
      }

      if (target?.kind === 'short-post' && authUser) {
        try {
          const matchedPostId = await runCachedQuery(
            `post_shortId_${target.shortId}`,
            { table: 'posts', shortId: target.shortId },
            async () => await supabaseDb.getPostIdByShortId(target.shortId),
            { ttlMs: 5 * 60 * 1000 }
          );
          if (matchedPostId) {
            setSelectedPostId(matchedPostId);
            setRoute('post-detail');
            return;
          }
        } catch {
          // Fall back to home below
        }
      }

      setRoute(authUser ? 'home' : 'login');
    };

    const handleUrlUpdated = (evt: Event) => {
      const nextUrl = (evt as CustomEvent<string>).detail;
      if (typeof nextUrl === 'string' && nextUrl.startsWith('/')) {
        currentUrlRef.current = nextUrl;
      }
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('yuhengge:url-updated', handleUrlUpdated);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('yuhengge:url-updated', handleUrlUpdated);
      if (historyBackTimerRef.current) {
        clearTimeout(historyBackTimerRef.current);
        historyBackTimerRef.current = null;
      }
    };
  }, [authUser, runCachedQuery, applyNavSnapshot]);

  const handleSelectAuthor = (authorId: string) => {
    setPrevRoute(routeRef.current);
    setSelectedAuthorId(authorId);
    setRoute('author-profile');
  };

  // 1.5. Protect copyright rights / 禁止右键和复制，特定条件除外
  useEffect(() => {
    // Disable right click / contextmenu globally unless targeting writing panels or dedicated forms
    const handleContextMenu = (e: MouseEvent) => {
      const target = e.target;
      if (!target || !(target instanceof Element)) return;
      
      const isCreatorOrForm = 
        target.closest('#write-page') || 
        target.closest('#write-post-container') ||
        target.closest('#onboarding-form') ||
        target.closest('#settings-form') ||
        target.closest('.allow-right-click');

      if (isCreatorOrForm) {
        return;
      }
      e.preventDefault();
    };

    // Disable standard copy operations globally except for the author writer interface or form inputs
    const handleCopy = (e: ClipboardEvent) => {
      const target = e.target;
      if (!target || !(target instanceof Element)) return;
      
      const isCreatorWrite = 
        target.closest('#write-page') || 
        target.closest('#write-post-container') ||
        target.closest('.allow-copy') || 
        target.closest('input') || 
        target.closest('textarea') || 
        target.closest('[contenteditable="true"]');

      if (!isCreatorWrite) {
        e.preventDefault();
      }
    };

    // Disable paste operations generally, but definitely allow inside inputs and textareas (such as search bar, etc.)
    const handlePaste = (e: ClipboardEvent) => {
      const target = e.target;
      if (!target || !(target instanceof Element)) return;

      const isInputOrTextArea = 
        target.closest('input') || 
        target.closest('textarea') || 
        target.closest('[contenteditable="true"]') ||
        target.closest('#write-page') ||
        target.closest('#write-post-container') ||
        target.closest('.allow-paste');

      if (!isInputOrTextArea) {
        e.preventDefault();
      }
    };

    window.addEventListener('contextmenu', handleContextMenu, { capture: true });
    window.addEventListener('copy', handleCopy, { capture: true });
    window.addEventListener('paste', handlePaste, { capture: true });

    return () => {
      window.removeEventListener('contextmenu', handleContextMenu, { capture: true });
      window.removeEventListener('copy', handleCopy, { capture: true });
      window.removeEventListener('paste', handlePaste, { capture: true });
    };
  }, []);

  const [showLogoutDialog, setShowLogoutDialog] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [route]);

  // Register top-level App modals, drawers, and reading focus mode on the central LIFO back stack
  useOverlayBackHandler(isBossMode, () => setIsBossMode(false), { closeOnEscape: true });
  useOverlayBackHandler(showDownloadModal, () => setShowDownloadModal(false), { closeOnEscape: true });
  useOverlayBackHandler(showChangelogModal, () => setShowChangelogModal(false), { closeOnEscape: true });
  useOverlayBackHandler(showLogoutDialog, () => setShowLogoutDialog(false), { closeOnEscape: true });
  useOverlayBackHandler(showNotifications, () => setShowNotifications(false), { closeOnEscape: true });
  useOverlayBackHandler(isMobileMenuOpen, () => setIsMobileMenuOpen(false), { closeOnEscape: true });
  useOverlayBackHandler(isFocusMode, () => setIsFocusMode(false), { closeOnEscape: true });

  const handleNavigateBackRef = React.useRef(handleNavigateBack);
  handleNavigateBackRef.current = handleNavigateBack;

  const backButtonContextRef = React.useRef({
    route,
    hasUser: Boolean(authUser),
  });

  useEffect(() => {
    backButtonContextRef.current = {
      route,
      hasUser: Boolean(authUser),
    };
  }, [route, authUser]);

  // Handle Capacitor Android hardware back button / gesture navigation
  useEffect(() => {
    let isNative = false;
    try {
      isNative = Capacitor.isNativePlatform();
    } catch {
      isNative = false;
    }
    if (!isNative) return;

    let listenerHandle: { remove: () => Promise<void> } | null = null;
    let disposed = false;

    const registerBackButton = async () => {
      try {
        const handle = await CapacitorApp.addListener('backButton', () => {
          // 1. Close topmost open modal, drawer, lightbox, or focus mode first
          if (tryCloseTopOverlay()) {
            return;
          }

          const customEvt = new CustomEvent('yuhengge:back-button', { cancelable: true });
          window.dispatchEvent(customEvt);
          if (customEvt.defaultPrevented) {
            return;
          }

          // 2. Step-by-step history back when not at root route
          const ctx = backButtonContextRef.current;
          if (ctx.route !== 'home' && ctx.route !== 'login') {
            handleNavigateBackRef.current();
            return;
          }

          // 3. Double-tap guard at root route
          const now = Date.now();
          if (now - lastBackPressAtRef.current < 2000) {
            void CapacitorApp.exitApp();
          } else {
            lastBackPressAtRef.current = now;
            showAppToast('再按一次退出应用', 'info');
          }
        });

        if (disposed) {
          void handle.remove();
        } else {
          listenerHandle = handle;
        }
      } catch (err) {
        console.warn('Failed to register Capacitor backButton listener:', err);
      }
    };

    void registerBackButton();

    return () => {
      disposed = true;
      if (listenerHandle) {
        void listenerHandle.remove();
      }
    };
  }, []);

  const pendingSafeModeRef = React.useRef<{ uid: string; payload: Record<string, unknown> } | null>(null);

  const debouncedSyncSafeMode = React.useMemo(
    () =>
      debounce(() => {
        const pending = pendingSafeModeRef.current;
        pendingSafeModeRef.current = null;
        if (!pending || !pending.uid || pending.uid.startsWith('mock-') || isQuotaPaused()) return;
        if (activeAuthUidRef.current && activeAuthUidRef.current !== pending.uid) return;
        supabaseDb.updateUser(pending.uid, pending.payload as Partial<AppUser>).catch((err) => {
          if (isSupabaseTransientOrRateLimitError(err)) {
            markQuotaPaused(false);
            return;
          }
          console.warn('Failed to persist Safe Mode settings to Supabase:', err);
        });
      }, 800),
    []
  );

  useEffect(() => {
    const flushSafeModeIfValid = () => {
      const pending = pendingSafeModeRef.current;
      if (
        pending &&
        userRef.current?.uid === pending.uid &&
        (!activeAuthUidRef.current || activeAuthUidRef.current === pending.uid)
      ) {
        debouncedSyncSafeMode.flush();
      } else {
        pendingSafeModeRef.current = null;
        debouncedSyncSafeMode.cancel();
      }
    };

    const handlePageHide = () => flushSafeModeIfValid();
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      flushSafeModeIfValid();
    };
  }, [debouncedSyncSafeMode]);

  const handleLogout = async () => {
    pendingSafeModeRef.current = null;
    debouncedSyncSafeMode.cancel();
    resetConnectionManager();
    activeAuthUidRef.current = null;
    setAuthLoading(true);
    
    // 1. Perform Supabase Auth signOut
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.error("Supabase sign out error:", err);
    }

    // 2. Clear standard memory states, localCacheRef, queryCacheRef & client cache
    clearClientDataCache();
    localCacheRef.current = {
      userProfiles: {},
      notificationsByUid: {},
      notifiedIds: new Set<string>(),
    };
    queryCacheRef.current = {};
    setNotifications([]);
    setUser(null);
    setAuthUser(null);
    setSelectedPostId(null);
    setEditingPostId(null);
    
    // 3. Clear localStorage and sessionStorage entirely to purge active states (including sb-* tokens)
    try {
      safeLocalStorage.clear();
      safeSessionStorage.clear();
    } catch (storageErr) {
      console.error("Error clearing local/session storage:", storageErr);
    }

    // 4. Purge any residual IndexedDB databases
    try {
      if (window.indexedDB && typeof window.indexedDB.databases === 'function') {
        const dbs = await window.indexedDB.databases();
        for (const dbInfo of dbs) {
          if (dbInfo.name) {
            window.indexedDB.deleteDatabase(dbInfo.name);
          }
        }
      }
    } catch (idbErr) {
      console.error("Error purging IndexedDB databases:", idbErr);
    }
    
    // 5. Navigate softly to the clean login screen and reload to wipe any remaining contexts
    setRoute('login');
    setAuthLoading(false);
    window.location.reload();
  };

  const handleAccountDeactivated = React.useCallback(async () => {
    pendingSafeModeRef.current = null;
    debouncedSyncSafeMode.cancel();
    resetConnectionManager();
    activeAuthUidRef.current = null;
    setShowLogoutDialog(false);
    setIsMobileMenuOpen(false);
    setShowNotifications(false);

    try {
      await forceSignOutAndClearLocalSession();
    } catch {
      // Ignore sign-out errors during post-deactivation cleanup
    }

    clearClientDataCache();
    localCacheRef.current = {
      userProfiles: {},
      notificationsByUid: {},
      notifiedIds: new Set<string>(),
    };
    queryCacheRef.current = {};
    setNotifications([]);
    setUser(null);
    setAuthUser(null);
    setSelectedPostId(null);
    setSelectedAuthorId(null);
    setEditingPostId(null);
    setActiveMessageUserId(null);
    setIsPasswordRecovery(false);
    setBanNotice(null);

    try {
      safeLocalStorage.clear();
      safeSessionStorage.clear();
    } catch {
      // ignore storage errors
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
      // ignore IndexedDB cleanup errors
    }

    replaceNextSyncRef.current = true;
    setAuthLoading(false);
    setProfileLoading(false);
    setRoute('login');
    showAppToast('您的账号已永久注销，感谢曾与欲衡阁同行。', 'info');
  }, [debouncedSyncSafeMode, resetConnectionManager]);

  const handleAuthSuccess = (verifiedProfile?: AppUser) => {
    if (verifiedProfile && !extractBanStatusFromRecord(verifiedProfile).isBanned && !isDeactivatedRecord(verifiedProfile)) {
      const compliantProfile = applyMinorComplianceToUser(verifiedProfile);
      if (compliantProfile.uid) {
        localCacheRef.current.userProfiles[compliantProfile.uid] = compliantProfile;
      }
      setUser(compliantProfile);
      setProfileLoading(false);
      setAuthLoading(false);
      setBanNotice(null);
    }
    setRoute('home');
  };

  const handleSelectPost = (postId: string) => {
    setSelectedPostId(postId);
    setRoute('post-detail');
  };

  const handleEditPost = (postId: string) => {
    setEditingPostId(postId);
    setRoute('write');
  };

  const handleActivateSafeMode = React.useCallback(() => {
    triggerSafeModeReset();
    setIsBossMode(false);
    setShowNotifications(false);
    setIsMobileMenuOpen(false);
    setIsFocusMode(false);

    if (user) {
      const needsFilterUpdate = user.filterR18 !== true;
      const needsAutoBlurUpdate = user.autoBlurR18 !== true;
      if (needsFilterUpdate || needsAutoBlurUpdate) {
        setUser((prev) =>
          prev ? { ...prev, filterR18: true, autoBlurR18: true } : prev
        );
        try {
          mongoClient.saveUserSettings(user.uid, {
            username: user.username,
            avatar: user.avatar,
            email: user.email,
            role: user.role,
            filterR18: true,
          });
        } catch {
          // Ignore local mongo mirror failures
        }
        if (user.uid && !user.uid.startsWith('mock-')) {
          const existingPayload =
            pendingSafeModeRef.current && pendingSafeModeRef.current.uid === user.uid
              ? pendingSafeModeRef.current.payload
              : {};
          pendingSafeModeRef.current = {
            uid: user.uid,
            payload: { ...existingPayload, filterR18: true, autoBlurR18: true },
          };
          debouncedSyncSafeMode();
        }
      }
    }

    if (route === 'write') {
      showAppToast('已开启安全模式，R18 内容已隐藏保护（当前编辑内容已保留）', 'success');
      return;
    }

    if (route === 'post-detail' && activePostMeta?.id === selectedPostId && activePostMeta?.isR18) {
      setSelectedPostId(null);
      setRoute('home');
      showAppToast('已开启一键安全模式，已退出 R18 详情并恢复保护视图', 'success');
      return;
    }

    showAppToast('已开启一键安全模式，R18 内容已隐藏并恢复保护', 'success');
  }, [user, route, activePostMeta, selectedPostId]);

  // Rendering screen based on state
  const renderContent = () => {
    if (backendError) {
      return (
        <div className="max-w-2xl mx-auto px-4 py-12" id="supabase-offline-troubleshooter">
          <div className="bg-white rounded-3xl p-8 border border-amber-100 shadow-md space-y-6">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-amber-50 rounded-2xl text-amber-600">
                <Shield className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-xl font-bold text-gray-900">Supabase 云端数据库连接受阻</h3>
                <p className="text-xs font-semibold text-amber-600 mt-1 uppercase tracking-wider font-mono">
                  Error Code: Client Offline / RLS or Schema Pending
                </p>
              </div>
            </div>

            <div className="text-sm text-gray-600 space-y-3 leading-relaxed">
              <p>
                已完成账号身份验证，但在向 Supabase PostgreSQL 获取或认领个人档案时返回异常：<br />
                <code className="block bg-gray-50 border border-gray-100 p-2.5 rounded-lg text-xs font-mono text-rose-600 font-bold overflow-x-auto my-2">
                  {backendError}
                </code>
              </p>
              
              <div className="space-y-4 border-t border-gray-100 pt-4 mt-4">
                <h4 className="font-bold text-gray-900">🛠️ 解决此问题的核心自查步骤：</h4>
                <ol className="list-decimal list-inside space-y-3 text-xs text-gray-500 font-medium">
                  <li>
                    <strong className="text-gray-800">确认已在 Supabase SQL Editor 执行建表脚本：</strong><br />
                    进入 <a href={`https://supabase.com/dashboard/project/${SUPABASE_PROJECT_REF}/sql/new`} target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:underline">Supabase Dashboard</a> ➔ SQL Editor ➔ 粘贴并运行仓库根目录的 <span className="font-mono bg-zinc-100 px-1 py-0.5 rounded text-zinc-800 font-bold">supabase/schema.sql</span>（包含表结构、RLS 策略及 <span className="font-mono">claim_or_create_user_profile</span> 函数）。
                  </li>
                  <li>
                    <strong className="text-gray-800">确认 Auth URL Configuration 回调白名单已配置：</strong><br />
                    在 Authentication ➔ URL Configuration ➔ Redirect URLs 中添加当前域 <span className="font-mono bg-zinc-100 px-1 py-0.5 rounded text-zinc-800 font-bold">{window.location.origin}/**</span>、<span className="font-mono bg-zinc-100 px-1 py-0.5 rounded text-zinc-800 font-bold">https://yuhengge.vercel.app/**</span> 与 <span className="font-mono bg-zinc-100 px-1 py-0.5 rounded text-zinc-800 font-bold">com.secret.reading://auth-callback</span>。
                  </li>
                  <li>
                    <strong className="text-gray-800">检查 Google Provider 是否启用：</strong><br />
                    在 Authentication ➔ Providers ➔ Google 中开启并填写 Google Client ID / Secret。
                  </li>
                </ol>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-4 border-t border-gray-100">
              <button
                onClick={() => {
                  setBackendError(null);
                  resetConnectionManager();
                  setSubscriptionEpoch((n) => n + 1);
                }}
                className="flex-1 py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-2xl text-xs transition-all shadow-sm shadow-indigo-600/15 flex items-center justify-center gap-2 cursor-pointer"
              >
                🔄 重新尝试连接
              </button>
              
              <button
                onClick={() => {
                  const emailVal = (authUser?.email || 'zhoyilee@gmail.com').toLowerCase().trim();
                  const meta = (authUser?.user_metadata || {}) as Record<string, unknown>;
                  const mockDevUser: AppUser = {
                    uid: authUser?.id || 'mock-admin-uid',
                    email: emailVal,
                    username: String(meta.full_name || meta.name || '特邀体验官 (本地沙盒)'),
                    birthday: '2000-01-01',
                    avatar: String(meta.avatar_url || meta.picture || DEFAULT_AVATAR_URL),
                    role: isBootstrapOwnerEmail(emailVal) ? 'owner' : 'reader',
                    createdAt: new Date().toISOString(),
                    onboarded: true,
                  };
                  setUser(mockDevUser);
                  setBackendError(null);
                  setProfileLoading(false);
                  setAuthLoading(false);
                  setRoute('home');
                }}
                className="flex-1 py-3 px-4 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold rounded-2xl text-xs transition-all border border-emerald-100/60 flex items-center justify-center gap-2 cursor-pointer"
              >
                🎮 本地沙盒试用模式 ➔
              </button>
            </div>
            
            <p className="text-center text-[10px] text-gray-400">
              💡 提示：本地沙盒模式不依赖任何数据库，您可以直接进入浏览、测试和操作。
            </p>
          </div>
        </div>
      );
    }

    if (authLoading || profileLoading) {
      return (
        <div className="flex flex-col items-center justify-center min-h-[60vh] text-center p-6" id="app-loading-screen">
          <Loader2 className="h-9 w-9 animate-spin text-indigo-600 mb-4" />
          <p className="text-sm font-medium text-gray-700">正在进入欲衡阁专栏，请稍候...</p>
          <p className="text-xs text-gray-400 mt-2 max-w-xs">若加载时间较长，您可以点击下方按钮直接进入系统</p>
          <button
            onClick={() => {
              setAuthLoading(false);
              setProfileLoading(false);
            }}
            className="mt-5 px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 text-xs font-bold rounded-xl transition-all cursor-pointer border border-indigo-100 shadow-3xs"
          >
            直接进入应用 ➔
          </button>
        </div>
      );
    }

    // Determine if user requires onboarding setup
    const needsOnboarding = user && user.onboarded !== true;

    const currentUserBan = user ? extractBanStatusFromRecord(user) : { isBanned: false, reason: '', bannedUntil: null };
    if (user && currentUserBan.isBanned) {
      return (
        <div className="max-w-xl mx-auto mt-20 p-8 text-center bg-white rounded-3xl border border-rose-100 shadow-xl animate-fade-in">
          <div className="h-14 w-14 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <ShieldAlert className="h-8 w-8" />
          </div>
          <h2 className="text-xl font-bold font-display text-gray-900">您的账户已被封禁冻结</h2>
          <p className="text-gray-500 mt-3 text-sm leading-relaxed">
            经平台管理员核实，您的账号或其关联邮箱现已被执行封禁处理，无法继续访问欲衡阁。
          </p>
          <div className="mt-4 rounded-2xl bg-rose-50 border border-rose-100 p-4 text-left text-xs text-rose-800 space-y-1.5">
            <div>
              <span className="font-bold">封禁原因：</span>
              <span>{currentUserBan.reason || '违反社区规范'}</span>
            </div>
            <div>
              <span className="font-bold">封禁期限：</span>
              <span>
                {currentUserBan.bannedUntil
                  ? `${formatBannedUntilDateTime(currentUserBan.bannedUntil)} 自动解封（${formatBanDurationRemaining(currentUserBan.bannedUntil)}）`
                  : '永久封禁'}
              </span>
            </div>
          </div>
          <button
            onClick={() => handleLogout()}
            className="mt-6 px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs transition-all cursor-pointer"
          >
            退出账号并返回登录
          </button>
        </div>
      );
    }

    if (isPasswordRecovery && authUser) {
      return (
        <Login
          initialMode="recovery"
          onNavigate={setRoute}
          onSuccess={handleAuthSuccess}
          banNotice={banNotice}
          onBanBlocked={setBanNotice}
          onClearBanNotice={() => setBanNotice(null)}
          onRecoveryComplete={() => {
            setIsPasswordRecovery(false);
            setRoute('home');
          }}
        />
      );
    }

    if (route === 'terms' || route === 'privacy') {
      return (
        <LegalPages
          docType={route}
          onSwitchDoc={(nextDoc) => setRoute(nextDoc)}
          onBack={() => handleNavigateBack(authUser ? 'home' : 'login')}
          isAuthenticated={Boolean(authUser)}
        />
      );
    }

    if (!user && route !== 'login' && route !== 'register' && route !== 'post-detail') {
      return (
        <Login
          onNavigate={setRoute}
          onSuccess={handleAuthSuccess}
          banNotice={banNotice}
          onBanBlocked={setBanNotice}
          onClearBanNotice={() => setBanNotice(null)}
        />
      );
    }

    if (needsOnboarding) {
      return <Onboarding user={user} onComplete={() => setRoute('home')} />;
    }

    switch (route) {
      case 'login':
        return (
          <Login
            onNavigate={setRoute}
            onSuccess={handleAuthSuccess}
            banNotice={banNotice}
            onBanBlocked={setBanNotice}
            onClearBanNotice={() => setBanNotice(null)}
          />
        );
      case 'register':
        return (
          <Register
            onNavigate={setRoute}
            onSuccess={handleAuthSuccess}
            banNotice={banNotice}
            onBanBlocked={setBanNotice}
            onClearBanNotice={() => setBanNotice(null)}
          />
        );
      case 'home':
        return <Home user={user} onNavigate={setRoute} onSelectPost={handleSelectPost} onSelectAuthor={handleSelectAuthor} queryWithCache={runCachedQuery} />;
      case 'write':
        return (
          <Write
            user={user}
            draftId={editingPostId}
            onNavigate={setRoute}
            onBack={() => handleNavigateBack('home')}
          />
        );
      case 'post-detail':
        return (
          <PostDetail
            postId={selectedPostId || ''}
            user={user}
            onNavigate={setRoute}
            onEditPost={handleEditPost}
            onBack={() => handleNavigateBack('home')}
            onStartChat={(authorId) => {
              setActiveMessageUserId(authorId);
              setRoute('messages');
            }}
            onSelectPost={handleSelectPost}
            onSelectAuthor={handleSelectAuthor}
            isFocusMode={isFocusMode}
            onToggleFocusMode={setIsFocusMode}
            onPostLoaded={setActivePostMeta}
          />
        );
      case 'author-profile':
        return (
          <AuthorProfile
            authorId={selectedAuthorId || ''}
            user={user}
            onNavigate={setRoute}
            onSelectPost={handleSelectPost}
            onStartChat={(authorId) => {
              setActiveMessageUserId(authorId);
              setRoute('messages');
            }}
            onBack={() => handleNavigateBack(prevRoute && prevRoute !== 'author-profile' ? prevRoute : 'home')}
          />
        );
      case 'customer-service':
        return (
          <CustomerService
            user={user}
            onNavigate={setRoute}
            onStartChat={(ownerId) => {
              setActiveMessageUserId(ownerId);
              setRoute('messages');
            }}
            onBack={() => handleNavigateBack('home')}
          />
        );
      case 'admin':
        return (
          <Admin
            user={user}
            onNavigate={setRoute}
            onSelectPost={handleSelectPost}
            onSelectAuthor={handleSelectAuthor}
            onStartChat={(applicantId) => {
              setActiveMessageUserId(applicantId);
              setRoute('messages');
            }}
            onBack={() => handleNavigateBack('home')}
          />
        );
      case 'profile':
        return (
          <Profile
            user={user}
            onNavigate={setRoute}
            onSelectPost={handleSelectPost}
            onEditPost={handleEditPost}
            onSelectAuthor={handleSelectAuthor}
            onBack={() => handleNavigateBack('home')}
            onOpenSettings={openSettingsAtSection}
          />
        );
      case 'settings':
        return (
          <Settings
            user={user}
            initialSection={settingsInitialSection}
            onBack={() => handleNavigateBack('home')}
            onOpenDownloads={() => setShowDownloadModal(true)}
            onOpenChangelog={() => setShowChangelogModal(true)}
            onAccountDeactivated={handleAccountDeactivated}
            onOpenLegalDoc={(doc) => setRoute(doc)}
          />
        );
      case 'bookshelf':
        return (
          <Bookshelf
            user={user}
            onNavigate={setRoute}
            onSelectPost={handleSelectPost}
            onBack={() => handleNavigateBack('home')}
          />
        );
      case 'messages':
        return (
          <Messages
            user={user}
            onNavigate={setRoute}
            recipientId={activeMessageUserId}
            onBack={() => handleNavigateBack('home')}
          />
        );
      case 'terms':
      case 'privacy':
        return (
          <LegalPages
            docType={route}
            onSwitchDoc={(nextDoc) => setRoute(nextDoc)}
            onBack={() => handleNavigateBack('home')}
            isAuthenticated={Boolean(authUser)}
          />
        );
      default:
        return <Home user={user} onNavigate={setRoute} onSelectPost={handleSelectPost} onSelectAuthor={handleSelectAuthor} queryWithCache={runCachedQuery} />;
    }
  };

  const isLegalPage = route === 'terms' || route === 'privacy';
  const isAuthPage =
    isLegalPage ||
    route === 'login' ||
    route === 'register' ||
    (isPasswordRecovery && Boolean(authUser)) ||
    (!user && route !== 'post-detail');
  const needsOnboarding = user && user.onboarded !== true;

  return (
    <MotionConfig reducedMotion="user">
    <div className="min-h-dvh flex flex-col bg-[#fafafa]">
      {/* Dynamic Header / Navigation Bar */}
      {!isAuthPage && user && !needsOnboarding && !isFocusMode && (
        <>
          <header className="sticky top-0 z-40 bg-white/85 backdrop-blur-md border-b border-gray-100/80 shadow-xs pt-safe" id="app-nav-bar">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-3">
            {/* Title / Logo */}
            <div
              onClick={() => setRoute('home')}
              className="flex items-center gap-2 cursor-pointer group hover:opacity-90 transition-opacity shrink-0"
            >
              <div className="h-8 w-8 sm:h-9 sm:w-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-bold tracking-wider shadow-sm shadow-indigo-600/20 group-hover:scale-105 transition-transform">
                秘
              </div>
              <div className="flex flex-col">
                <div className="flex items-center gap-1.5">
                  <span className="block font-display font-extrabold text-sm text-gray-900 tracking-tight leading-none whitespace-nowrap">
                    欲衡阁
                  </span>
                </div>
                <span className="hidden sm:block font-sans text-[10px] text-gray-400 font-bold mt-1 uppercase tracking-wider leading-none whitespace-nowrap">
                  PREMIUM READING
                </span>
              </div>
            </div>

            {/* Menu options block (Full inline nav at >= lg 1024px; compact drawer trigger below lg so tablets never wrap) */}
            <nav className="flex items-center gap-1 sm:gap-1.5 lg:gap-2 shrink-0">
              <button
                onClick={() => setRoute('home')}
                className={`hidden lg:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${route === 'home' ? 'bg-indigo-50 text-indigo-600' : 'text-gray-500 hover:text-gray-800 hover:bg-gray-50'}`}
              >
                <Compass className="h-4 w-4" />
                <span>专栏推荐</span>
              </button>

              <button
                onClick={() => setRoute('bookshelf')}
                className={`hidden lg:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${route === 'bookshelf' ? 'bg-indigo-50 text-indigo-600' : 'text-gray-500 hover:text-gray-800 hover:bg-gray-50'}`}
              >
                <Bookmark className="h-4 w-4" />
                <span>我的书架</span>
              </button>

              <button
                onClick={() => {
                  setActiveMessageUserId(null); // Clear any preselected recipient on direct click
                  setRoute('messages');
                }}
                className={`hidden lg:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${route === 'messages' ? 'bg-indigo-50 text-indigo-600' : 'text-gray-500 hover:text-gray-800 hover:bg-gray-50'}`}
              >
                <MessageSquare className="h-4 w-4" />
                <span>私人来信</span>
              </button>

              <button
                onClick={() => setRoute('customer-service')}
                className={`hidden lg:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${route === 'customer-service' ? 'bg-indigo-50 text-indigo-600' : 'text-gray-500 hover:text-gray-800 hover:bg-gray-50'}`}
              >
                <Headphones className="h-4 w-4" />
                <span>智能客服</span>
              </button>

              {user.role === 'owner' && (
                <button
                  onClick={() => setRoute('admin')}
                  className={`hidden lg:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${route === 'admin' ? 'bg-indigo-50 text-indigo-600' : 'text-gray-500 hover:text-gray-800 hover:bg-gray-50'}`}
                >
                  <Shield className="h-4 w-4" />
                  <span>管理后台</span>
                </button>
              )}

              <button
                onClick={() => setRoute('profile')}
                className={`hidden lg:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${route === 'profile' ? 'bg-indigo-50 text-indigo-600' : 'text-gray-500 hover:text-gray-800 hover:bg-gray-50'}`}
              >
                <User className="h-4 w-4" />
                <span>个人中心</span>
              </button>

              <DownloadCenterButton
                variant="nav"
                onClick={() => setShowDownloadModal(true)}
                className="hidden lg:inline-flex whitespace-nowrap shrink-0"
              />

              {/* One-Click Safe Mode Quick Control */}
              {(() => {
                const isSafeModeOn = user.filterR18 !== false;
                return (
                  <button
                    type="button"
                    onClick={handleActivateSafeMode}
                    title={
                      isSafeModeOn
                        ? '安全模式已启用（点击可立即重置所有 R18 遮罩）'
                        : '点击一键开启安全模式：隐藏 R18 内容并恢复模糊遮罩'
                    }
                    className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-all cursor-pointer ${
                      isSafeModeOn
                        ? 'bg-emerald-50/80 text-emerald-700 border-emerald-200/70 hover:bg-emerald-100/80'
                        : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100 shadow-2xs'
                    }`}
                    id="quick-safe-mode-btn"
                  >
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    <span className="hidden min-[380px]:inline">
                      {isSafeModeOn ? '安全模式' : '一键安全'}
                    </span>
                  </button>
                );
              })()}

              {/* Notification Bell with Badge */}
              <div className="relative">
                <button
                  onClick={() => {
                    setShowNotifications(!showNotifications);
                    const env = detectPlatformEnvironment();
                    if (!env.isNativeApp && typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'default') {
                      window.Notification.requestPermission().catch(() => {});
                    }
                  }}
                  title="通知中心"
                  className={`min-h-[40px] min-w-[40px] flex items-center justify-center p-2 rounded-xl transition-all relative cursor-pointer ${showNotifications ? 'bg-indigo-50 text-indigo-600' : 'text-gray-400 hover:text-gray-600 hover:bg-gray-50'}`}
                >
                  {notifications.some(n => !n.read) ? (
                    <BellRing className="h-4.5 w-4.5 text-indigo-600 animate-pulse" />
                  ) : (
                    <Bell className="h-4.5 w-4.5" />
                  )}
                  {notifications.filter(n => !n.read).length > 0 && (
                    <span className="absolute top-0.5 right-0.5 bg-rose-600 text-white font-bold text-[9px] min-w-4 h-4 rounded-full flex items-center justify-center px-1 border border-white">
                      {notifications.filter(n => !n.read).length}
                    </span>
                  )}
                </button>

                {/* Notifications Dropdown Panel */}
                <AnimatePresence>
                  {showNotifications && (
                    <>
                      {/* Click outside overlay */}
                      <div className="fixed inset-0 z-40 cursor-default" onClick={() => setShowNotifications(false)} />
                      
                      <motion.div
                        initial={{ opacity: 0, y: 10, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 8, scale: 0.96 }}
                        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                        className="fixed sm:absolute right-3 sm:right-0 top-16 sm:top-auto sm:mt-2 w-[calc(100vw-1.5rem)] sm:w-96 max-w-sm bg-white rounded-2xl border border-gray-150/70 shadow-xl z-50 overflow-hidden flex flex-col max-h-[75dvh] sm:max-h-[480px]"
                      >
                        {/* Header */}
                        <div className="p-4 border-b border-gray-100 flex items-center justify-between bg-zinc-50/50">
                          <h4 className="font-display font-bold text-gray-900 text-sm flex items-center gap-1.5">
                            通知中心
                            {notifications.filter(n => !n.read).length > 0 && (
                              <span className="bg-rose-50 text-rose-700 text-[10px] px-1.5 py-0.5 rounded-full font-bold">
                                {notifications.filter(n => !n.read).length}条未读
                              </span>
                            )}
                          </h4>
                          {notifications.filter(n => !n.read).length > 0 && (
                            <button
                              onClick={handleMarkAllAsRead}
                              className="text-xs text-indigo-600 hover:text-indigo-700 font-bold hover:underline"
                            >
                              全部已读
                            </button>
                          )}
                        </div>

                        {/* List */}
                        <div className="overflow-y-auto divide-y divide-gray-50 flex-grow scrollbar-thin">
                          {notifications.length === 0 ? (
                            <div className="py-12 px-4 text-center">
                              <Bell className="h-8 w-8 text-gray-350 mx-auto mb-2" />
                              <p className="text-xs font-semibold text-gray-400">暂无任何通知</p>
                              <p className="text-[10px] text-gray-300 mt-1">关注作者或收到点赞时会在此通知</p>
                            </div>
                          ) : (
                            notifications.map((notif) => (
                              <div
                                key={notif.id}
                                onClick={() => {
                                  handleMarkAsRead(notif.id);
                                  if (notif.postId) {
                                    handleSelectPost(notif.postId);
                                  }
                                  setShowNotifications(false);
                                }}
                                className={`p-3.5 flex gap-3 transition-colors cursor-pointer text-left ${notif.read ? 'bg-white hover:bg-zinc-50/60' : 'bg-indigo-50/20 hover:bg-indigo-50/45 border-l-2 border-indigo-600'}`}
                              >
                                {notif.senderAvatar ? (
                                  <img
                                    src={getDisplayImageUrl(notif.senderAvatar, {
                                      fallback: DEFAULT_AVATAR_FALLBACK_URL,
                                      width: 96,
                                      height: 96,
                                      crop: 'fill',
                                      quality: 'auto:good',
                                    })}
                                    alt="Avatar"
                                    referrerPolicy="no-referrer"
                                    className="h-8 w-8 rounded-full object-cover shrink-0 border border-zinc-100"
                                  />
                                ) : (
                                  <div className="h-8 w-8 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold text-xs shrink-0">
                                    {notif.senderName?.slice(0, 1) || '系'}
                                  </div>
                                )}
                                
                                <div className="flex-1 min-w-0 space-y-1">
                                  <div className="flex items-center justify-between gap-1.5">
                                    <span className="font-bold text-[11px] text-gray-800 truncate">
                                      {notif.senderName}
                                    </span>
                                    <span className="text-[9px] text-gray-400 font-medium shrink-0 font-mono">
                                      {new Date(notif.createdAt).toLocaleDateString()}
                                    </span>
                                  </div>
                                  <p className="text-xs font-semibold text-gray-900 leading-snug">
                                    {notif.title}
                                  </p>
                                  <p className="text-[11px] text-gray-500 leading-relaxed font-medium break-words">
                                    {notif.body}
                                  </p>
                                </div>

                                <div className="flex flex-col justify-between items-end shrink-0 gap-2">
                                  <button
                                    onClick={(e) => handleDeleteNotification(notif.id, e)}
                                    className="p-1 rounded text-gray-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                                    title="删除此通知"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                  {!notif.read && (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleMarkAsRead(notif.id);
                                      }}
                                      className="p-1 rounded text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 transition-colors"
                                      title="设为已读"
                                    >
                                      <Check className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))
                          )}
                        </div>

                        {/* Footer info explaining browser pushes */}
                        <div className="p-3 border-t border-gray-100 bg-zinc-50/40 text-[10px] text-gray-400 flex items-center justify-between font-medium">
                          {detectPlatformEnvironment().isNativeApp ? (
                            <span>🔔 应用内消息实时同步提醒已开启</span>
                          ) : (
                            <>
                              <span>🔔 开启浏览器桌面通知，即使离开页面也能收到推送。</span>
                              <button
                                onClick={() => {
                                  if (typeof window !== 'undefined' && 'Notification' in window) {
                                    window.Notification.requestPermission()
                                      .then((permission) => {
                                        showAppToast(
                                          permission === 'granted'
                                            ? '桌面通知授权成功！'
                                            : '桌面通知授权已被拒绝，请在浏览器设置中开启。',
                                          permission === 'granted' ? 'success' : 'warning'
                                        );
                                      })
                                      .catch(() => {
                                        showAppToast('当前运行环境不支持网页桌面通知授权。', 'info');
                                      });
                                  } else {
                                    showAppToast('当前浏览器不支持桌面通知。', 'info');
                                  }
                                }}
                                className="text-indigo-600 font-bold hover:underline font-display cursor-pointer"
                              >
                                立即开启
                              </button>
                            </>
                          )}
                        </div>
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>

              <button
                onClick={() => openSettingsAtSection('basic')}
                title="个人资料设置"
                className={`hidden lg:inline-flex p-2 rounded-xl transition-all cursor-pointer ${route === 'settings' ? 'bg-indigo-50 text-indigo-600' : 'text-gray-400 hover:text-gray-600 hover:bg-gray-50'}`}
              >
                <SettingsIcon className="h-4.5 w-4.5" />
              </button>

              <div className="hidden lg:block h-4 w-px bg-gray-200 mx-1 sm:mx-2"></div>

              <button
                onClick={() => setShowLogoutDialog(true)}
                title="退出当前账号"
                className="hidden lg:inline-flex p-2 rounded-xl text-gray-400 hover:text-rose-600 hover:bg-rose-50 transition-all cursor-pointer"
                id="logout-button-nav"
              >
                <LogOut className="h-4.5 w-4.5" />
              </button>

              {/* Hamburger Menu Trigger for Mobile & Tablet */}
              <button
                onClick={() => setIsMobileMenuOpen(true)}
                title="打开菜单"
                className="inline-flex lg:hidden min-h-[40px] min-w-[40px] items-center justify-center p-2 rounded-xl text-gray-500 hover:text-gray-700 hover:bg-gray-50 transition-all cursor-pointer"
              >
                <Menu className="h-5 w-5" />
              </button>
            </nav>
          </div>
        </header>

        {/* Mobile & Tablet Slide-Out Navigation Drawer */}
        <AnimatePresence>
          {isMobileMenuOpen && (
            <>
              {/* Backdrop */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                onClick={() => setIsMobileMenuOpen(false)}
                className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs lg:hidden"
              />

              {/* Drawer panel */}
              <motion.div
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                transition={{ type: 'spring', damping: 28, stiffness: 260 }}
                className="fixed top-0 right-0 bottom-0 z-50 w-72 sm:w-80 max-w-[85vw] bg-white shadow-2xl lg:hidden border-l border-gray-100 flex flex-col text-left pt-safe pb-safe"
              >
                {/* Header inside drawer */}
                <div className="p-4 border-b border-gray-100 flex items-center justify-between bg-zinc-50/50">
                  <div className="flex items-center gap-2">
                    <div className="h-8 w-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-bold text-sm">
                      秘
                    </div>
                    <div className="flex flex-col">
                      <span className="font-display font-extrabold text-sm text-gray-900 leading-none">
                        功能导航
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-xl transition-all cursor-pointer"
                  >
                    <X className="h-4.5 w-4.5" />
                  </button>
                </div>

                {/* Content Links inside drawer */}
                <div className="flex-1 overflow-y-auto p-4 space-y-2">
                  <button
                    onClick={() => { setRoute('home'); }}
                    className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${route === 'home' ? 'bg-indigo-50 text-indigo-600' : 'text-gray-600 hover:bg-gray-50'}`}
                  >
                    <Compass className="h-4.5 w-4.5" />
                    <span>专栏推荐</span>
                  </button>

                  <button
                    onClick={() => { setRoute('bookshelf'); }}
                    className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${route === 'bookshelf' ? 'bg-indigo-50 text-indigo-600' : 'text-gray-600 hover:bg-gray-50'}`}
                  >
                    <Bookmark className="h-4.5 w-4.5" />
                    <span>我的书架</span>
                  </button>

                  <button
                    onClick={() => {
                      setActiveMessageUserId(null);
                      setRoute('messages');
                    }}
                    className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${route === 'messages' ? 'bg-indigo-50 text-indigo-600' : 'text-gray-600 hover:bg-gray-50'}`}
                  >
                    <MessageSquare className="h-4.5 w-4.5" />
                    <span>私人来信</span>
                  </button>

                  <button
                    onClick={() => { setRoute('customer-service'); setIsMobileMenuOpen(false); }}
                    className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${route === 'customer-service' ? 'bg-indigo-50 text-indigo-600' : 'text-gray-600 hover:bg-gray-50'}`}
                  >
                    <Headphones className="h-4.5 w-4.5" />
                    <span>智能客服</span>
                  </button>

                  {user.role === 'owner' && (
                    <button
                      onClick={() => { setRoute('admin'); }}
                      className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${route === 'admin' ? 'bg-indigo-50 text-indigo-600' : 'text-gray-600 hover:bg-gray-50'}`}
                    >
                      <Shield className="h-4.5 w-4.5" />
                      <span>管理后台</span>
                    </button>
                  )}

                  <button
                    onClick={() => { setRoute('profile'); setIsMobileMenuOpen(false); }}
                    className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${route === 'profile' ? 'bg-indigo-50 text-indigo-600' : 'text-gray-600 hover:bg-gray-50'}`}
                  >
                    <User className="h-4.5 w-4.5" />
                    <span>个人中心</span>
                  </button>

                  {user && user.role === 'reader' && (
                    <button
                      onClick={() => { setRoute('profile'); setIsMobileMenuOpen(false); }}
                      className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold text-amber-700 bg-amber-50 hover:bg-amber-100/80 transition-all cursor-pointer"
                    >
                      <PenTool className="h-4.5 w-4.5 text-amber-600 animate-pulse" />
                      <span>申请成为作者 🖋️</span>
                    </button>
                  )}

                  <DownloadCenterButton
                    variant="drawer"
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      setShowDownloadModal(true);
                    }}
                  />

                  <div className="h-px bg-gray-100 my-3"></div>

                  <button
                    type="button"
                    onClick={handleActivateSafeMode}
                    className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                      user.filterR18 !== false
                        ? 'bg-emerald-50/80 text-emerald-700 border-emerald-200/70 hover:bg-emerald-100/80'
                        : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <ShieldCheck className="h-4.5 w-4.5 shrink-0" />
                      <span>{user.filterR18 !== false ? '安全模式（保护中）' : '一键开启安全模式'}</span>
                    </span>
                    <span className="text-[10px] font-semibold opacity-80">
                      {user.filterR18 !== false ? '重置遮罩' : '立即隐藏'}
                    </span>
                  </button>

                  <button
                    onClick={() => { openSettingsAtSection('basic'); }}
                    className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${route === 'settings' ? 'bg-indigo-50 text-indigo-600' : 'text-gray-600 hover:bg-gray-50'}`}
                  >
                    <SettingsIcon className="h-4.5 w-4.5" />
                    <span>个人资料设置</span>
                  </button>

                  <button
                    onClick={() => { setShowLogoutDialog(true); setIsMobileMenuOpen(false); }}
                    className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50/50 transition-all cursor-pointer text-left"
                  >
                    <LogOut className="h-4.5 w-4.5" />
                    <span>退出当前账号</span>
                  </button>
                </div>

                {/* Profile brief footer inside drawer */}
                <div className="p-4 border-t border-gray-100 bg-zinc-50/50 flex items-center gap-3">
                  {user.avatar ? (
                    <img
                      src={getDisplayImageUrl(user.avatar, {
                        fallback: DEFAULT_AVATAR_FALLBACK_URL,
                        width: 112,
                        height: 112,
                        crop: 'fill',
                        quality: 'auto:good',
                      })}
                      className="h-9 w-9 rounded-full object-cover border border-zinc-250 shadow-3xs"
                      alt="Avatar"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="h-9 w-9 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold text-xs shrink-0">
                      {user.username?.slice(0, 1) || 'U'}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-gray-800 truncate leading-tight">{user.username}</p>
                    <p className="text-[10px] text-gray-400 font-medium truncate mt-0.5">{user.email || '未绑定邮箱'}</p>
                  </div>
                </div>
              </motion.div>
            </>
          )}
        </AnimatePresence>
        </>
      )}

      {/* Primary body view wrapper with smooth compositor route transitions */}
      <main className="flex-grow w-full">
        <AnimatePresence mode="wait">
          <motion.div
            key={route + (selectedPostId || '') + (selectedAuthorId || '') + (editingPostId || '')}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="w-full"
          >
            {renderContent()}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Simple footer indicator */}
      {!isAuthPage && !isFocusMode && (
        <footer className="py-5 sm:py-6 text-center text-[10px] text-gray-400 border-t border-gray-100/60 bg-white pb-safe">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2.5">
            <span className="font-medium">© 2026 欲衡阁 · 私密阅读专栏. 阮梅230 刻晴95.</span>
            <div className="flex flex-wrap items-center justify-center gap-3 font-semibold text-gray-500">
              <span className="bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded font-mono">
                v{CURRENT_APP_VERSION}
              </span>
              <button
                type="button"
                onClick={() => setShowChangelogModal(true)}
                className="inline-flex items-center gap-1 hover:text-indigo-600 hover:underline cursor-pointer"
              >
                <History className="h-3 w-3" />
                <span>历史更新</span>
              </button>
              <button
                type="button"
                onClick={() => openDownloadUrl(getGitHubReleasesPageUrl())}
                className="inline-flex items-center gap-1 hover:text-indigo-600 hover:underline cursor-pointer"
              >
                <span>GitHub Releases</span>
                <ExternalLink className="h-3 w-3" />
              </button>
              <button onClick={() => setRoute('terms')} className="hover:text-indigo-600 hover:underline cursor-pointer">
                服务条款
              </button>
              <button onClick={() => setRoute('privacy')} className="hover:text-indigo-600 hover:underline cursor-pointer">
                隐私政策
              </button>
              <button onClick={() => openSettingsAtSection('basic')} className="hover:text-indigo-600 hover:underline cursor-pointer">
                个人资料设置
              </button>
            </div>
          </div>
        </footer>
      )}

      {/* 退出登录确认模态框 */}
      <AnimatePresence>
        {showLogoutDialog && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs" id="logout-confirm-modal">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-xl border border-gray-100/60"
            >
              <div className="flex items-center gap-3 text-rose-600 mb-3" id="logout-modal-title">
                <div className="p-2.5 bg-rose-50 rounded-xl">
                  <LogOut className="h-6 w-6" />
                </div>
                <h3 className="text-lg font-bold text-gray-900">退出当前账号</h3>
              </div>
              
              <p className="text-sm text-gray-500 mb-6 leading-relaxed" id="logout-modal-desc">
                您确定要退出当前登录会话吗？此操作仅清除本机登录状态并跳转回登录界面，不会注销您的账号数据（如需永久销毁账号，请前往个人资料设置 → 账号安全）。
              </p>
              
              <div className="flex gap-3">
                <button
                  onClick={() => setShowLogoutDialog(false)}
                  className="flex-1 py-2.5 bg-gray-50 hover:bg-gray-100 text-gray-600 font-semibold rounded-xl text-xs transition-all cursor-pointer"
                  id="cancel-logout-btn"
                >
                  取消
                </button>
                <button
                  onClick={() => {
                    setShowLogoutDialog(false);
                    handleLogout();
                  }}
                  className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-semibold rounded-xl text-xs transition-all cursor-pointer shadow-sm shadow-rose-600/10"
                  id="confirm-logout-btn"
                >
                  确认退出
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Global Boss Key Overlay (一键防窥模式) */}
      <BossKeyOverlay
        isOpen={isBossMode}
        onClose={() => setIsBossMode(false)}
      />

      {/* Unified Multi-Platform Download Center */}
      <DownloadCenterModal
        isOpen={showDownloadModal}
        onClose={() => setShowDownloadModal(false)}
      />

      {/* AI-Enhanced Historical Changelog Modal */}
      <ChangelogModal
        isOpen={showChangelogModal}
        onClose={() => setShowChangelogModal(false)}
      />

      {/* Global Cross-Platform Toast Notifications */}
      <ToastHost />
    </div>
    </MotionConfig>
  );
}
