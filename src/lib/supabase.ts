import { createClient, Session, User as SupabaseAuthUser } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import {
  Announcement,
  AppUser,
  AuthorApplication,
  AuthorQuestion,
  Booklist,
  Bookmark,
  CampaignEvent,
  Comment,
  CPVoteTheme,
  Follow,
  HistoryItem,
  Message,
  Notification,
  Post,
  ReadingTimeStats,
  Report,
  Series,
  ShortReview,
  StoryBounty,
  UserStreak,
  WritingSubscription,
} from '../types';
import { detectPlatformEnvironment } from '../utils/platform';

const DEFAULT_SUPABASE_URL = 'https://orvyeueymeohrpubdmdu.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY =
  'sb_publishable_tWoP6vqsPuaUOPnmpDLTQA_A9NMQnMW';

export const SUPABASE_URL: string =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ||
  DEFAULT_SUPABASE_URL;

export const SUPABASE_PUBLISHABLE_KEY: string =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ||
  DEFAULT_SUPABASE_PUBLISHABLE_KEY;

export const NATIVE_OAUTH_REDIRECT_URL = 'com.secret.reading://auth-callback';
export const DEFAULT_AVATAR_URL =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80';

export const BOOTSTRAP_OWNER_EMAILS = [
  'zhoyilee@gmail.com',
  'junyit.luee11@gmail.com',
  'omnige.noreply@gmail.com',
];

const memoryAuthStorageFallback = new Map<string, string>();

const safeAuthStorage = {
  getItem(key: string): string | null {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage.getItem(key);
      }
    } catch {
      // Fallback to in-memory storage inside strict sandboxed iframes
    }
    return memoryAuthStorageFallback.get(key) ?? null;
  },
  setItem(key: string, value: string): void {
    memoryAuthStorageFallback.set(key, value);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, value);
      }
    } catch {
      // Ignore storage write errors in strict sandboxed iframes
    }
  },
  removeItem(key: string): void {
    memoryAuthStorageFallback.delete(key);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage removal errors in strict sandboxed iframes
    }
  },
};

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    flowType: 'pkce',
    detectSessionInUrl: true,
    persistSession: true,
    autoRefreshToken: true,
    storage: safeAuthStorage,
  },
});

export function isBootstrapOwnerEmail(email?: string | null): boolean {
  if (!email) return false;
  return BOOTSTRAP_OWNER_EMAILS.includes(email.toLowerCase().trim());
}

export function isSupabaseTransientOrRateLimitError(err: unknown): boolean {
  if (!err) return false;
  const anyErr = err as { code?: string; status?: number; message?: string };
  const code = String(anyErr.code || '').toLowerCase();
  const status = Number(anyErr.status || 0);
  const msg = String(anyErr.message || err || '').toLowerCase();
  return (
    status === 429 ||
    status === 503 ||
    status === 504 ||
    code === '429' ||
    code.includes('rate_limit') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests') ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('offline') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('unavailable')
  );
}

export function getWebOAuthRedirectUrl(): string {
  if (typeof window === 'undefined') {
    return 'https://yuhengge.vercel.app';
  }
  return window.location.origin;
}

export function getEmailAuthRedirectUrl(): string {
  try {
    if (Capacitor.isNativePlatform()) {
      return NATIVE_OAUTH_REDIRECT_URL;
    }
  } catch {
    // ignore non-native runtime
  }
  return getWebOAuthRedirectUrl();
}

function shouldUsePopupForWebOAuth(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const env = detectPlatformEnvironment();
    if (env.isDesktopApp) return true;
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export async function exchangeOAuthCallbackUrl(callbackUrl: string): Promise<Session | null> {
  try {
    const parsed = new URL(callbackUrl);
    const code = parsed.searchParams.get('code');
    if (code) {
      const { data, error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) throw error;
      return data.session;
    }

    if (parsed.hash && parsed.hash.length > 1) {
      const hashParams = new URLSearchParams(parsed.hash.slice(1));
      const access_token = hashParams.get('access_token');
      const refresh_token = hashParams.get('refresh_token');
      if (access_token && refresh_token) {
        const { data, error } = await supabase.auth.setSession({
          access_token,
          refresh_token,
        });
        if (error) throw error;
        return data.session;
      }
    }

    const oauthError =
      parsed.searchParams.get('error_description') ||
      parsed.searchParams.get('error');
    if (oauthError) {
      throw new Error(decodeURIComponent(oauthError));
    }
  } catch (err) {
    throw err;
  }
  return null;
}

export type OAuthProviderId = 'google' | 'github' | 'discord';

export function getOAuthProviderLabel(provider: OAuthProviderId | string): string {
  switch (String(provider).toLowerCase()) {
    case 'google':
      return 'Google';
    case 'github':
      return 'GitHub';
    case 'discord':
      return 'Discord';
    case 'email':
      return '邮箱密码';
    default:
      return String(provider || '第三方账号');
  }
}

function getOAuthQueryParams(provider: OAuthProviderId): Record<string, string> | undefined {
  if (provider === 'google') {
    return {
      prompt: 'select_account',
      access_type: 'offline',
    };
  }
  return undefined;
}

async function runOAuthPopupFlow(
  authorizeUrl: string,
  providerLabel: string,
  flowMode: 'signin' | 'link'
): Promise<Session | null> {
  const width = 540;
  const height = 680;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
  const popup = window.open(
    authorizeUrl,
    'supabase_oauth_popup',
    `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,status=no,resizable=yes,scrollbars=yes`
  );

  if (!popup) {
    if (window.self === window.top) {
      window.location.assign(authorizeUrl);
      return null;
    }
    throw new Error('浏览器拦截了授权弹窗，请允许本网站弹出窗口后重试。');
  }

  return await new Promise<Session | null>((resolve, reject) => {
    let settled = false;
    let finishing = false;
    let pollTimer: number | null = null;
    let timeoutTimer: number | null = null;
    let channel: BroadcastChannel | null = null;

    const cleanup = () => {
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (timeoutTimer !== null) window.clearTimeout(timeoutTimer);
      window.removeEventListener('message', onWindowMessage);
      window.removeEventListener('storage', onStorageChange);
      if (channel) {
        try {
          channel.close();
        } catch {
          // ignore
        }
      }
    };

    const finishWithCallback = async (options?: {
      callbackUrl?: string;
      exchangedInPopup?: boolean;
    }) => {
      if (settled || finishing) return;
      finishing = true;

      try {
        let exchangedSession: Session | null = null;

        if (!options?.exchangedInPopup && options?.callbackUrl) {
          exchangedSession = await exchangeOAuthCallbackUrl(options.callbackUrl).catch(() => null);
        }

        if (flowMode === 'link' && !exchangedSession) {
          await supabase.auth.refreshSession().catch(() => {});
        }

        const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
        if (sessionErr) {
          settled = true;
          cleanup();
          reject(sessionErr);
          return;
        }

        settled = true;
        cleanup();
        try {
          if (!popup.closed) popup.close();
        } catch {
          // ignore
        }
        resolve(exchangedSession || sessionData.session || null);
      } catch (err) {
        settled = true;
        cleanup();
        try {
          if (!popup.closed) popup.close();
        } catch {
          // ignore
        }
        reject(err);
      }
    };

    const failWithError = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        if (!popup.closed) popup.close();
      } catch {
        // ignore
      }
      reject(new Error(message));
    };

    const onWindowMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data && event.data.type === 'supabase-oauth-complete') {
        if (event.data.error) {
          failWithError(String(event.data.error));
          return;
        }
        void finishWithCallback({
          callbackUrl:
            typeof event.data.callbackUrl === 'string' ? event.data.callbackUrl : undefined,
          exchangedInPopup: Boolean(event.data.exchanged),
        });
      }
    };

    const onStorageChange = (event: StorageEvent) => {
      if (event.key && event.key.includes('auth-token') && event.newValue) {
        void finishWithCallback({ exchangedInPopup: true });
      }
    };

    window.addEventListener('message', onWindowMessage);
    window.addEventListener('storage', onStorageChange);

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('yuhengge-oauth');
        channel.onmessage = (event) => {
          if (event.data && event.data.type === 'supabase-oauth-complete') {
            if (event.data.error) {
              failWithError(String(event.data.error));
              return;
            }
            void finishWithCallback({
              callbackUrl:
                typeof event.data.callbackUrl === 'string' ? event.data.callbackUrl : undefined,
              exchangedInPopup: Boolean(event.data.exchanged),
            });
          }
        };
      } catch {
        channel = null;
      }
    }

    let sameOriginCallbackSeenAt: number | null = null;
    let fallbackExchanged = false;

    pollTimer = window.setInterval(async () => {
      if (settled || finishing) return;
      try {
        const href = popup.location?.href;
        if (href && href.startsWith(window.location.origin)) {
          if (href.includes('error_description=') || href.includes('error=')) {
            const parsedErr = new URL(href);
            const msg =
              parsedErr.searchParams.get('error_description') ||
              parsedErr.searchParams.get('error') ||
              `${providerLabel} 授权失败。`;
            failWithError(decodeURIComponent(msg));
            return;
          }

          if (href.includes('code=') || href.includes('access_token=')) {
            if (flowMode === 'signin') {
              const { data: existingSession } = await supabase.auth.getSession();
              if (existingSession.session) {
                await finishWithCallback({ exchangedInPopup: true });
                return;
              }
            }
            if (sameOriginCallbackSeenAt === null) {
              sameOriginCallbackSeenAt = Date.now();
            } else if (!fallbackExchanged && Date.now() - sameOriginCallbackSeenAt > 1200) {
              fallbackExchanged = true;
              await finishWithCallback({ callbackUrl: href, exchangedInPopup: false });
              return;
            }
          }
        }
      } catch {
        // Cross-origin while user is on provider / Supabase auth screens
      }

      if (popup.closed && !finishing && !settled) {
        if (flowMode === 'link') {
          await supabase.auth.refreshSession().catch(() => {});
          settled = true;
          cleanup();
          const { data: sessionData } = await supabase.auth.getSession();
          resolve(sessionData.session || null);
          return;
        }

        const { data: sessionData } = await supabase.auth.getSession();
        if (sessionData.session) {
          await finishWithCallback({ exchangedInPopup: true });
        } else {
          failWithError(`您已取消 ${providerLabel} 登录。`);
        }
      }
    }, 320);

    timeoutTimer = window.setTimeout(() => {
      failWithError(`${providerLabel} 授权超时，请重试。`);
    }, 180000);
  });
}

export async function signInWithOAuthProvider(
  provider: OAuthProviderId
): Promise<Session | null> {
  const providerLabel = getOAuthProviderLabel(provider);
  const queryParams = getOAuthQueryParams(provider);

  let isNative = false;
  try {
    isNative = Capacitor.isNativePlatform();
  } catch {
    isNative = false;
  }

  if (isNative) {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: NATIVE_OAUTH_REDIRECT_URL,
        skipBrowserRedirect: true,
        ...(queryParams ? { queryParams } : {}),
      },
    });
    if (error) throw error;
    if (!data?.url) {
      throw new Error(`未能生成 ${providerLabel} 登录授权链接，请稍后重试。`);
    }
    await Browser.open({
      url: data.url,
      presentationStyle: 'popover',
    });
    return null;
  }

  const redirectTo = getWebOAuthRedirectUrl();
  const usePopup = shouldUsePopupForWebOAuth();

  if (!usePopup) {
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo,
        ...(queryParams ? { queryParams } : {}),
      },
    });
    if (error) throw error;
    return null;
  }

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo,
      skipBrowserRedirect: true,
      ...(queryParams ? { queryParams } : {}),
    },
  });
  if (error) throw error;
  if (!data?.url) {
    throw new Error(`未能获取 ${providerLabel} OAuth 授权地址。`);
  }

  return await runOAuthPopupFlow(data.url, providerLabel, 'signin');
}

export async function signInWithGoogleOAuth(): Promise<Session | null> {
  return await signInWithOAuthProvider('google');
}

export async function linkOAuthIdentity(
  provider: OAuthProviderId
): Promise<Session | null> {
  const providerLabel = getOAuthProviderLabel(provider);
  const queryParams = getOAuthQueryParams(provider);

  let isNative = false;
  try {
    isNative = Capacitor.isNativePlatform();
  } catch {
    isNative = false;
  }

  if (isNative) {
    const { data, error } = await supabase.auth.linkIdentity({
      provider,
      options: {
        redirectTo: NATIVE_OAUTH_REDIRECT_URL,
        skipBrowserRedirect: true,
        ...(queryParams ? { queryParams } : {}),
      },
    });
    if (error) throw error;
    if (!data?.url) {
      throw new Error(`未能生成 ${providerLabel} 账号绑定链接，请稍后重试。`);
    }
    await Browser.open({
      url: data.url,
      presentationStyle: 'popover',
    });
    return null;
  }

  const redirectTo = getWebOAuthRedirectUrl();
  const usePopup = shouldUsePopupForWebOAuth();

  if (!usePopup) {
    try {
      window.sessionStorage.setItem('yuhengge_post_oauth_settings_section', 'security');
    } catch {
      // ignore storage errors
    }
    const { error } = await supabase.auth.linkIdentity({
      provider,
      options: {
        redirectTo,
        ...(queryParams ? { queryParams } : {}),
      },
    });
    if (error) throw error;
    return null;
  }

  const { data, error } = await supabase.auth.linkIdentity({
    provider,
    options: {
      redirectTo,
      skipBrowserRedirect: true,
      ...(queryParams ? { queryParams } : {}),
    },
  });
  if (error) throw error;
  if (!data?.url) {
    throw new Error(`未能获取 ${providerLabel} 身份绑定地址。`);
  }

  return await runOAuthPopupFlow(data.url, providerLabel, 'link');
}

export async function claimOrCreateUserProfile(): Promise<AppUser> {
  const { data, error } = await supabase.rpc('claim_or_create_user_profile');
  if (error) {
    throw error;
  }
  if (!data) {
    throw new Error('未能获取或初始化用户资料。');
  }
  return mapRowToAppUser(data as Record<string, unknown>);
}

export function buildFallbackProfileFromAuthUser(authUser: SupabaseAuthUser): AppUser {
  const email = (authUser.email || '').toLowerCase().trim();
  const meta = (authUser.user_metadata || {}) as Record<string, unknown>;
  const displayName =
    String(meta.username || meta.full_name || meta.name || '').trim() ||
    `读者_${authUser.id.slice(0, 6)}`;
  const avatar =
    String(meta.avatar_url || meta.picture || '').trim() || DEFAULT_AVATAR_URL;
  return {
    uid: authUser.id,
    email,
    username: displayName,
    birthday: '',
    avatar,
    role: isBootstrapOwnerEmail(email) ? 'owner' : 'reader',
    createdAt: new Date().toISOString(),
    onboarded: true,
  };
}

// ============================================================================
// Row <-> Domain Model Mappers (snake_case PostgreSQL <-> camelCase TS)
// ============================================================================

export function mapRowToAppUser(row: Record<string, any>): AppUser {
  const rawStatus = String(row.status || 'active').toLowerCase().trim();
  const isDeactivated = Boolean(
    row.is_deactivated ?? row.isDeactivated ?? rawStatus === 'deactivated'
  );

  if (isDeactivated) {
    return {
      uid: String(row.id || row.uid || ''),
      email: '',
      username: '已注销用户',
      birthday: '',
      avatar: '',
      role: 'reader',
      createdAt: String(row.created_at || row.createdAt || new Date().toISOString()),
      onboarded: false,
      filterR18: true,
      autoBlurR18: true,
      status: 'deactivated',
      isDeactivated: true,
      deactivatedAt: row.deactivated_at ?? row.deactivatedAt ?? null,
      isBanned: false,
      wasBanned: Boolean(row.was_banned ?? row.wasBanned ?? false),
      banReason: undefined,
      bannedUntil: null,
      level: 'normal',
      authorTag: 'all_ages',
      authorNoteTheme: 'warm_paper',
      authorSchedule: '',
      updatePlan: '',
      badges: [],
      ageConfirmed: false,
      isMuted: false,
    };
  }

  const rawBannedUntil = row.banned_until ?? row.bannedUntil ?? null;
  const parsedUntilMs = rawBannedUntil ? Date.parse(String(rawBannedUntil)) : NaN;
  const isExpiredTimedBan = Boolean(rawBannedUntil) && Number.isFinite(parsedUntilMs) && parsedUntilMs <= Date.now();

  const rawIsBanned = Boolean(
    row.is_banned ?? row.isBanned ?? (rawStatus === 'frozen' || rawStatus === 'banned')
  );
  const isBanned = rawIsBanned && !isExpiredTimedBan;
  const status: AppUser['status'] = !isBanned
    ? 'active'
    : rawStatus === 'banned'
      ? 'banned'
      : 'frozen';
  const banReason = isBanned
    ? String(row.ban_reason ?? row.banReason ?? row.frozen_reason ?? row.frozenReason ?? '').trim()
    : '';
  const bannedUntil =
    isBanned && rawBannedUntil && Number.isFinite(parsedUntilMs)
      ? new Date(parsedUntilMs).toISOString()
      : null;

  const birthday = row.birthday ? String(row.birthday).trim() : '';
  const isMinor = (() => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthday);
    if (!match) return false;
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    const bd = new Date(y, m - 1, d);
    if (bd.getFullYear() !== y || bd.getMonth() !== m - 1 || bd.getDate() !== d) return false;
    const now = new Date();
    let age = now.getFullYear() - y;
    const diff = now.getMonth() + 1 - m;
    if (diff < 0 || (diff === 0 && now.getDate() < d)) age -= 1;
    return age < 18;
  })();

  const rawAuthorTag = String(row.author_tag ?? row.authorTag ?? 'all_ages').trim().toLowerCase();
  const authorTag: AppUser['authorTag'] = rawAuthorTag === 'r18' ? 'r18' : 'all_ages';

  const rawNoteTheme = String(row.author_note_theme ?? row.authorNoteTheme ?? 'warm_paper').trim();
  const authorNoteTheme: AppUser['authorNoteTheme'] =
    rawNoteTheme === 'ink_gold' || rawNoteTheme === 'indigo_mist' || rawNoteTheme === 'rose_silk'
      ? rawNoteTheme
      : 'warm_paper';

  return {
    uid: String(row.id || row.uid || row.auth_id || ''),
    email: String(row.email || '').trim().toLowerCase(),
    username: String(row.username || '读者'),
    birthday,
    avatar: String(row.avatar || DEFAULT_AVATAR_URL),
    role: (row.role as AppUser['role']) || 'reader',
    createdAt: String(row.created_at || row.createdAt || new Date().toISOString()),
    onboarded: Boolean(row.onboarded),
    filterR18: isMinor
      ? true
      : row.filter_r18 !== undefined
        ? Boolean(row.filter_r18)
        : row.filterR18 !== undefined
          ? Boolean(row.filterR18)
          : true,
    autoBlurR18: isMinor
      ? true
      : row.auto_blur_r18 !== undefined
        ? Boolean(row.auto_blur_r18)
        : row.autoBlurR18 !== undefined
          ? Boolean(row.autoBlurR18)
          : true,
    status,
    isDeactivated: false,
    deactivatedAt: null,
    isBanned,
    wasBanned: Boolean(row.was_banned ?? row.wasBanned ?? false),
    banReason: banReason || undefined,
    bannedUntil,
    level: (row.level as AppUser['level']) || 'normal',
    authorTag,
    authorNoteTheme,
    authorSchedule: String(row.author_schedule ?? row.authorSchedule ?? ''),
    updatePlan: row.update_plan ?? row.updatePlan ?? '',
    lastPunchIn: row.last_punch_in ?? row.lastPunchIn ?? undefined,
    punchInStreak: Number(row.punch_in_streak ?? row.punchInStreak ?? 0),
    lastCheckInDate: row.last_check_in_date ?? row.lastCheckInDate ?? undefined,
    streakDays: Number(row.streak_days ?? row.streakDays ?? 0),
    badges: Array.isArray(row.badges) ? row.badges : [],
    ageConfirmed: Boolean(row.age_confirmed ?? row.ageConfirmed ?? false),
    isMuted: Boolean(row.is_muted ?? row.isMuted ?? false),
  };
}

export function mapAppUserPatchToRow(patch: Partial<AppUser>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (patch.email !== undefined) out.email = patch.email.trim().toLowerCase();
  if (patch.username !== undefined) out.username = patch.username;
  if (patch.birthday !== undefined) out.birthday = patch.birthday;
  if (patch.avatar !== undefined) out.avatar = patch.avatar;
  if (patch.role !== undefined) out.role = patch.role;
  if (patch.onboarded !== undefined) out.onboarded = patch.onboarded;
  if (patch.filterR18 !== undefined) out.filter_r18 = patch.filterR18;
  if (patch.autoBlurR18 !== undefined) out.auto_blur_r18 = patch.autoBlurR18;
  if (patch.status !== undefined) out.status = patch.status;
  if (patch.isDeactivated !== undefined) out.is_deactivated = patch.isDeactivated;
  if (patch.deactivatedAt !== undefined) out.deactivated_at = patch.deactivatedAt;
  if (patch.isBanned !== undefined) out.is_banned = patch.isBanned;
  if (patch.banReason !== undefined) out.ban_reason = patch.banReason;
  if (patch.bannedUntil !== undefined) out.banned_until = patch.bannedUntil;
  if (patch.level !== undefined) out.level = patch.level;
  if (patch.authorTag !== undefined) out.author_tag = patch.authorTag;
  if (patch.authorNoteTheme !== undefined) out.author_note_theme = patch.authorNoteTheme;
  if (patch.authorSchedule !== undefined) out.author_schedule = patch.authorSchedule;
  if (patch.updatePlan !== undefined) out.update_plan = patch.updatePlan;
  if (patch.lastPunchIn !== undefined) out.last_punch_in = patch.lastPunchIn;
  if (patch.punchInStreak !== undefined) out.punch_in_streak = patch.punchInStreak;
  if (patch.lastCheckInDate !== undefined) out.last_check_in_date = patch.lastCheckInDate;
  if (patch.streakDays !== undefined) out.streak_days = patch.streakDays;
  if (patch.badges !== undefined) out.badges = patch.badges;
  if (patch.ageConfirmed !== undefined) out.age_confirmed = patch.ageConfirmed;
  if (patch.isMuted !== undefined) out.is_muted = patch.isMuted;
  return out;
}

export function mapRowToPost(row: Record<string, any>): Post {
  return {
    id: String(row.id),
    title: String(row.title || ''),
    content: String(row.content || ''),
    authorId: String(row.author_id ?? row.authorId ?? ''),
    authorName: String(row.author_name ?? row.authorName ?? ''),
    authorAvatar: String(row.author_avatar ?? row.authorAvatar ?? ''),
    images: Array.isArray(row.images) ? row.images : [],
    coverImage: String(row.cover_image ?? row.coverImage ?? ''),
    likes: Number(row.likes ?? 0),
    likers: Array.isArray(row.likers) ? row.likers : [],
    status: (row.status as Post['status']) || 'draft',
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? row.updatedAt ?? new Date().toISOString()),
    isR18: Boolean(row.is_r18 ?? row.isR18 ?? false),
    tags: Array.isArray(row.tags) ? row.tags : [],
    isPinned: Boolean(row.is_pinned ?? row.isPinned ?? false),
    isRecommended: Boolean(row.is_recommended ?? row.isRecommended ?? false),
    recommendedAt: row.recommended_at ?? row.recommendedAt ?? null,
    publishAt: row.publish_at ?? row.publishAt ?? null,
    lastEditedAt: row.last_edited_at ?? row.lastEditedAt ?? null,
    views: Number(row.views ?? 0),
    collects: Number(row.collects ?? 0),
    shortId: row.short_id ?? row.shortId ?? undefined,
    seriesId: row.series_id ?? row.seriesId ?? undefined,
    seriesTitle: row.series_title ?? row.seriesTitle ?? undefined,
    seriesOrder: row.series_order !== undefined && row.series_order !== null ? Number(row.series_order) : row.seriesOrder,
    minLevel: row.min_level !== undefined && row.min_level !== null ? Number(row.min_level) : (row.minLevel ?? 1),
  };
}

export function mapPostToRow(post: Partial<Post> & { id?: string }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (post.id !== undefined) out.id = post.id;
  if (post.title !== undefined) out.title = post.title;
  if (post.content !== undefined) out.content = post.content;
  if (post.authorId !== undefined) out.author_id = post.authorId;
  if (post.authorName !== undefined) out.author_name = post.authorName;
  if (post.authorAvatar !== undefined) out.author_avatar = post.authorAvatar;
  if (post.images !== undefined) out.images = post.images;
  if (post.coverImage !== undefined) out.cover_image = post.coverImage;
  if (post.likes !== undefined) out.likes = post.likes;
  if (post.likers !== undefined) out.likers = post.likers;
  if (post.status !== undefined) out.status = post.status;
  if (post.createdAt !== undefined) out.created_at = post.createdAt;
  if (post.updatedAt !== undefined) out.updated_at = post.updatedAt;
  if (post.isR18 !== undefined) out.is_r18 = post.isR18;
  if (post.tags !== undefined) out.tags = post.tags;
  if (post.isPinned !== undefined) out.is_pinned = post.isPinned;
  if (post.isRecommended !== undefined) out.is_recommended = post.isRecommended;
  if (post.recommendedAt !== undefined) out.recommended_at = post.recommendedAt;
  if (post.publishAt !== undefined) out.publish_at = post.publishAt;
  if (post.lastEditedAt !== undefined) out.last_edited_at = post.lastEditedAt;
  if (post.views !== undefined) out.views = post.views;
  if (post.collects !== undefined) out.collects = post.collects;
  if (post.shortId !== undefined) out.short_id = post.shortId;
  if (post.seriesId !== undefined) out.series_id = post.seriesId;
  if (post.seriesTitle !== undefined) out.series_title = post.seriesTitle;
  if (post.seriesOrder !== undefined) out.series_order = post.seriesOrder;
  if (post.minLevel !== undefined) out.min_level = post.minLevel;
  return out;
}

export function mapRowToSeries(row: Record<string, any>): Series {
  return {
    id: String(row.id),
    authorId: String(row.author_id ?? row.authorId ?? ''),
    authorName: String(row.author_name ?? row.authorName ?? ''),
    title: String(row.title || ''),
    description: String(row.description || ''),
    coverImage: String(row.cover_image ?? row.coverImage ?? ''),
    status: (row.status as Series['status']) || 'ongoing',
    hasR18Content: Boolean(row.has_r18_content ?? row.hasR18Content ?? false),
    postsCount: Number(row.posts_count ?? row.postsCount ?? 0),
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? row.updatedAt ?? new Date().toISOString()),
  };
}

export function mapSeriesToRow(series: Partial<Series> & { id?: string }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (series.id !== undefined) out.id = series.id;
  if (series.authorId !== undefined) out.author_id = series.authorId;
  if (series.authorName !== undefined) out.author_name = series.authorName;
  if (series.title !== undefined) out.title = series.title;
  if (series.description !== undefined) out.description = series.description;
  if (series.coverImage !== undefined) out.cover_image = series.coverImage;
  if (series.status !== undefined) out.status = series.status;
  if (series.hasR18Content !== undefined) out.has_r18_content = series.hasR18Content;
  if (series.postsCount !== undefined) out.posts_count = series.postsCount;
  if (series.createdAt !== undefined) out.created_at = series.createdAt;
  if (series.updatedAt !== undefined) out.updated_at = series.updatedAt;
  return out;
}

export function mapRowToFollow(row: Record<string, any>): Follow {
  return {
    id: String(row.id || `${row.follower_id}_${row.following_id}`),
    followerId: String(row.follower_id ?? row.followerId ?? ''),
    followerName: String(row.follower_name ?? row.followerName ?? ''),
    followerAvatar: String(row.follower_avatar ?? row.followerAvatar ?? ''),
    followingId: String(row.following_id ?? row.followingId ?? ''),
    followingName: String(row.following_name ?? row.followingName ?? ''),
    followingAvatar: String(row.following_avatar ?? row.followingAvatar ?? ''),
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
  };
}

export function mapRowToNotification(row: Record<string, any>): Notification {
  return {
    id: String(row.id),
    recipientId: String(row.recipient_id ?? row.recipientId ?? ''),
    senderId: String(row.sender_id ?? row.senderId ?? ''),
    senderName: String(row.sender_name ?? row.senderName ?? ''),
    senderAvatar: String(row.sender_avatar ?? row.senderAvatar ?? ''),
    type: (row.type as Notification['type']) || 'system',
    title: String(row.title || ''),
    body: String(row.body || ''),
    postId: row.post_id ?? row.postId ?? undefined,
    postTitle: row.post_title ?? row.postTitle ?? undefined,
    read: Boolean(row.read),
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
  };
}

export function mapRowToBookmark(row: Record<string, any>): Bookmark {
  const st = (row.state || row.status || 'want') as Bookmark['state'];
  const author = String(row.author_name ?? row.post_author ?? row.authorName ?? row.postAuthor ?? '');
  const cover = String(row.cover_image ?? row.post_cover ?? row.coverImage ?? row.postCover ?? '');
  return {
    id: String(row.id),
    userId: String(row.user_id ?? row.userId ?? ''),
    postId: String(row.post_id ?? row.postId ?? ''),
    postTitle: String(row.post_title ?? row.postTitle ?? ''),
    authorName: author,
    postAuthor: author,
    coverImage: cover,
    postCover: cover,
    state: st,
    status: st,
    isR18: Boolean(row.is_r18 ?? row.isR18 ?? false),
    progress: Number(row.progress ?? 0),
    updatedAt: String(row.updated_at ?? row.updatedAt ?? new Date().toISOString()),
  };
}

export function mapRowToHistoryItem(row: Record<string, any>): HistoryItem {
  return {
    id: String(row.id),
    userId: String(row.user_id ?? row.userId ?? ''),
    postId: String(row.post_id ?? row.postId ?? ''),
    postTitle: String(row.post_title ?? row.postTitle ?? ''),
    authorName: String(row.author_name ?? row.authorName ?? ''),
    coverImage: String(row.cover_image ?? row.coverImage ?? ''),
    isR18: Boolean(row.is_r18 ?? row.isR18 ?? false),
    progress: Number(row.progress ?? 0),
    updatedAt: String(row.updated_at ?? row.updatedAt ?? new Date().toISOString()),
  };
}

export function mapRowToReport(row: Record<string, any>): Report {
  const rawTargetType = String(row.target_type ?? row.targetType ?? '').trim().toLowerCase();
  const targetUserId = String(row.target_user_id ?? row.targetUserId ?? '').trim();
  const inferredTargetType: Report['targetType'] =
    rawTargetType === 'user' || (!rawTargetType && targetUserId && !row.post_id && !row.postId)
      ? 'user'
      : 'post';
  const rawCategory = String(row.report_category ?? row.reportCategory ?? '').trim().toLowerCase();
  const reportCategory: Report['reportCategory'] =
    rawCategory === 'secondary_ban_evasion' ? 'secondary_ban_evasion' : 'normal';
  const evidenceRaw = row.evidence_urls ?? row.evidenceUrls;

  return {
    id: String(row.id),
    targetType: inferredTargetType,
    postId: String(row.post_id ?? row.postId ?? ''),
    postTitle: String(row.post_title ?? row.postTitle ?? ''),
    targetUserId: targetUserId || undefined,
    targetUsername: String(row.target_username ?? row.targetUsername ?? '').trim() || undefined,
    targetUserAvatar: String(row.target_user_avatar ?? row.targetUserAvatar ?? '').trim() || undefined,
    targetUserRole: (row.target_user_role ?? row.targetUserRole) as AppUser['role'] | undefined,
    reportCategory,
    evidenceUrls: Array.isArray(evidenceRaw) ? evidenceRaw.map((u) => String(u || '').trim()).filter(Boolean) : [],
    autoHandled: Boolean(row.auto_handled ?? row.autoHandled ?? false),
    matchedBannedUserId: String(row.matched_banned_user_id ?? row.matchedBannedUserId ?? '').trim() || undefined,
    matchedBannedUsername: String(row.matched_banned_username ?? row.matchedBannedUsername ?? '').trim() || undefined,
    adminNote: String(row.admin_note ?? row.adminNote ?? '').trim() || undefined,
    handledAt: row.handled_at ?? row.handledAt ?? null,
    reporterId: String(row.reporter_id ?? row.reporterId ?? ''),
    reporterName: String(row.reporter_name ?? row.reporterName ?? ''),
    reason: String(row.reason || ''),
    details: String(row.details || ''),
    status: (row.status as Report['status']) || 'pending',
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
  };
}

export function mapRowToAuthorApplication(row: Record<string, any>): AuthorApplication {
  return {
    id: String(row.id),
    userId: String(row.user_id ?? row.userId ?? ''),
    username: String(row.username || ''),
    email: String(row.email || ''),
    bio: String(row.bio || ''),
    sampleContent: String(row.sample_content ?? row.sampleContent ?? ''),
    status: (row.status as AuthorApplication['status']) || 'pending',
    rejectReason: row.reject_reason ?? row.rejectReason ?? undefined,
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
  };
}

export function mapRowToWritingSubscription(row: Record<string, any>): WritingSubscription {
  return {
    id: String(row.id),
    userId: String(row.user_id ?? row.userId ?? ''),
    username: String(row.username || ''),
    authorId: String(row.author_id ?? row.authorId ?? ''),
    authorName: String(row.author_name ?? row.authorName ?? ''),
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
  };
}

export function mapRowToComment(row: Record<string, any>): Comment {
  return {
    id: String(row.id),
    postId: String(row.post_id ?? row.postId ?? ''),
    userId: String(row.user_id ?? row.userId ?? ''),
    username: String(row.username || ''),
    avatar: String(row.avatar || ''),
    content: String(row.content || ''),
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
    replies: Array.isArray(row.replies) ? row.replies : [],
  };
}

export function mapRowToMessage(row: Record<string, any>): Message {
  const text = String(row.body ?? row.content ?? '');
  return {
    id: String(row.id),
    senderId: String(row.sender_id ?? row.senderId ?? ''),
    senderName: String(row.sender_name ?? row.senderName ?? ''),
    senderAvatar: String(row.sender_avatar ?? row.senderAvatar ?? ''),
    recipientId: String(row.recipient_id ?? row.recipientId ?? ''),
    recipientName: String(row.recipient_name ?? row.recipientName ?? ''),
    recipientAvatar: String(row.recipient_avatar ?? row.recipientAvatar ?? ''),
    body: text,
    content: text,
    read: Boolean(row.read),
    isSilent: Boolean(row.is_silent ?? row.isSilent ?? false),
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
  };
}

export function mapRowToAnnouncement(row: Record<string, any>): Announcement {
  return {
    id: String(row.id),
    title: String(row.title || ''),
    content: String(row.content || ''),
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
    active: Boolean(row.active),
  };
}

export function mapRowToShortReview(row: Record<string, any>): ShortReview {
  return {
    id: String(row.id),
    postId: String(row.post_id ?? row.postId ?? ''),
    userId: String(row.user_id ?? row.userId ?? ''),
    username: String(row.username || ''),
    avatar: String(row.avatar || ''),
    content: String(row.content || ''),
    isFeatured: Boolean(row.is_featured ?? row.isFeatured ?? false),
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
  };
}

export function mapRowToAuthorQuestion(row: Record<string, any>): AuthorQuestion {
  return {
    id: String(row.id),
    postId: String(row.post_id ?? row.postId ?? ''),
    userId: String(row.user_id ?? row.userId ?? ''),
    username: String(row.username || ''),
    avatar: String(row.avatar || ''),
    question: String(row.question || ''),
    answer: row.answer ?? undefined,
    answeredAt: row.answered_at ?? row.answeredAt ?? undefined,
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
  };
}

export function mapRowToStoryBounty(row: Record<string, any>): StoryBounty {
  return {
    id: String(row.id),
    userId: String(row.user_id ?? row.userId ?? ''),
    username: String(row.username || ''),
    avatar: String(row.avatar || ''),
    title: String(row.title || ''),
    description: String(row.description || ''),
    rewardAmount: Number(row.reward_amount ?? row.rewardAmount ?? 50),
    status: (row.status as StoryBounty['status']) || 'open',
    claims: Array.isArray(row.claims) ? row.claims : [],
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
  };
}

export function mapRowToCpPoll(row: Record<string, any>): CPVoteTheme {
  return {
    id: String(row.id),
    title: String(row.title || ''),
    description: String(row.description || ''),
    isActive: Boolean(row.is_active ?? row.isActive ?? false),
    candidates: Array.isArray(row.candidates) ? row.candidates : [],
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
  };
}

export function mapRowToUserStreak(row: Record<string, any>): UserStreak {
  return {
    id: String(row.id),
    userId: String(row.user_id ?? row.userId ?? row.id ?? ''),
    username: String(row.username || ''),
    streakCount: Number(row.streak_count ?? row.streakCount ?? 0),
    lastCheckedIn: String(row.last_checked_in ?? row.lastCheckedIn ?? ''),
    history: Array.isArray(row.history) ? row.history : [],
    badges: Array.isArray(row.badges) ? row.badges : [],
    updatedAt: String(row.updated_at ?? row.updatedAt ?? new Date().toISOString()),
  };
}

export function mapRowToBooklist(row: Record<string, any>): Booklist {
  return {
    id: String(row.id),
    userId: String(row.user_id ?? row.userId ?? ''),
    username: String(row.username || ''),
    userAvatar: String(row.user_avatar ?? row.userAvatar ?? ''),
    title: String(row.title || ''),
    description: String(row.description || ''),
    postIds: Array.isArray(row.post_ids) ? row.post_ids : Array.isArray(row.postIds) ? row.postIds : [],
    postsInfo: Array.isArray(row.posts_info) ? row.posts_info : Array.isArray(row.postsInfo) ? row.postsInfo : [],
    likes: Number(row.likes ?? 0),
    likers: Array.isArray(row.likers) ? row.likers : [],
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
  };
}

export function mapRowToCampaignEvent(row: Record<string, any>): CampaignEvent {
  return {
    id: String(row.id),
    title: String(row.title || ''),
    description: String(row.description || ''),
    type: (row.type as CampaignEvent['type']) || 'reading_punch',
    rules: String(row.rules || ''),
    startDate: String(row.start_date ?? row.startDate ?? ''),
    endDate: String(row.end_date ?? row.endDate ?? ''),
    isActive: Boolean(row.is_active ?? row.isActive ?? false),
    participantCount: Number(row.participant_count ?? row.participantCount ?? 0),
    participants: Array.isArray(row.participants) ? row.participants : [],
    rewards: String(row.rewards || ''),
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
  };
}

export function mapRowToReadingTimeStats(row: Record<string, any>): ReadingTimeStats {
  return {
    id: String(row.id),
    userId: String(row.user_id ?? row.userId ?? row.id ?? ''),
    totalMinutes: Number(row.total_minutes ?? row.totalMinutes ?? 0),
    monthlyMinutes: Number(row.monthly_minutes ?? row.monthlyMinutes ?? 0),
    weeklyMinutes: Number(row.weekly_minutes ?? row.weeklyMinutes ?? 0),
    lastReadDate: String(row.last_read_date ?? row.lastReadDate ?? ''),
    history: row.history && typeof row.history === 'object' ? row.history : {},
  };
}
