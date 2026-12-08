import type { Session, User as SupabaseAuthUser, UserIdentity } from '@supabase/supabase-js';
import { AppUser } from '../types';
import {
  OAuthProviderId,
  claimOrCreateUserProfile,
  getEmailAuthRedirectUrl,
  getOAuthProviderLabel,
  isSupabaseTransientOrRateLimitError,
  linkOAuthIdentity,
  mapRowToAppUser,
  signInWithOAuthProvider,
  supabase,
} from './supabase';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';

export interface AccountBanCheckResult {
  isBanned: boolean;
  reason: string;
  bannedUntil?: string | null;
}

export class BannedAccountError extends Error {
  public readonly reason: string;
  public readonly email: string;
  public readonly bannedUntil: string | null;

  constructor(
    message: string,
    reason = '',
    email = '',
    bannedUntil: string | null = null
  ) {
    super(message);
    this.name = 'BannedAccountError';
    this.reason = reason;
    this.email = email;
    this.bannedUntil = bannedUntil;
  }
}

export interface EmailSignUpResult {
  email: string;
  needsEmailConfirmation: boolean;
  session: Session | null;
  profile: AppUser | null;
}

export type AuthErrorContext =
  | 'login'
  | 'register'
  | 'register_otp'
  | 'forgot'
  | 'recovery'
  | 'recovery_otp'
  | 'change_password'
  | 'change_email'
  | 'email_change_otp'
  | 'oauth'
  | 'identity';

export const PASSWORD_POLICY_HINT =
  '密码需至少 6 位，且同时包含大写字母、小写字母、数字和特殊符号';
export const OTP_POLICY_HINT = '邮箱验证码为 6 位数字，有效期 10 分钟';

export interface StrongPasswordChecks {
  minLength: boolean;
  hasLowercase: boolean;
  hasUppercase: boolean;
  hasDigit: boolean;
  hasSymbol: boolean;
  isValid: boolean;
}

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_CODE_REGEX = /^\d{6}$/;

let otpRecoveryFlowDepth = 0;

export function beginOtpRecoveryFlow(): void {
  otpRecoveryFlowDepth += 1;
}

export function endOtpRecoveryFlow(): void {
  otpRecoveryFlowDepth = Math.max(0, otpRecoveryFlowDepth - 1);
}

export function isOtpRecoveryFlowInProgress(): boolean {
  return otpRecoveryFlowDepth > 0;
}

export function normalizeEmail(email?: string | null): string {
  return String(email || '').trim().toLowerCase();
}

export function isValidEmailFormat(email?: string | null): boolean {
  const normalized = normalizeEmail(email);
  return EMAIL_FORMAT_REGEX.test(normalized);
}

export function isValidOtpCode(code?: string | null): boolean {
  return OTP_CODE_REGEX.test(String(code || '').trim());
}

export function evaluateStrongPassword(password: string): StrongPasswordChecks {
  const value = String(password || '');
  const minLength = value.length >= 6;
  const hasLowercase = /[a-z]/.test(value);
  const hasUppercase = /[A-Z]/.test(value);
  const hasDigit = /\d/.test(value);
  const hasSymbol = /[^A-Za-z0-9\s]/.test(value);
  return {
    minLength,
    hasLowercase,
    hasUppercase,
    hasDigit,
    hasSymbol,
    isValid: minLength && hasLowercase && hasUppercase && hasDigit && hasSymbol,
  };
}

export function getStrongPasswordError(password: string): string | null {
  const value = String(password || '');
  if (!value) return '请输入密码';
  if (/\s/.test(value)) return '密码中请勿包含空格';
  const checks = evaluateStrongPassword(value);
  if (!checks.minLength) {
    return '密码长度最低为 6 位，且需包含大小写字母、数字和特殊符号';
  }
  const missing: string[] = [];
  if (!checks.hasUppercase) missing.push('大写字母');
  if (!checks.hasLowercase) missing.push('小写字母');
  if (!checks.hasDigit) missing.push('数字');
  if (!checks.hasSymbol) missing.push('特殊符号');
  if (missing.length > 0) {
    return `密码缺少${missing.join('、')}，请满足全部安全规则`;
  }
  return null;
}

function escapePostgrestLike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function isRpcMissingError(err: unknown): boolean {
  const anyErr = err as { code?: string; status?: number; message?: string };
  const code = String(anyErr?.code || '').toUpperCase();
  const msg = String(anyErr?.message || '').toLowerCase();
  return (
    code === '42883' ||
    code === 'PGRST202' ||
    anyErr?.status === 404 ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist')
  );
}

export function isTimedBanExpired(bannedUntil?: string | null): boolean {
  if (!bannedUntil) return false;
  const ts = Date.parse(String(bannedUntil));
  return Number.isFinite(ts) && ts <= Date.now();
}

export function formatBanDurationRemaining(bannedUntil?: string | null): string {
  if (!bannedUntil) return '永久封禁';
  const ts = Date.parse(String(bannedUntil));
  if (!Number.isFinite(ts)) return '永久封禁';
  const diffMs = ts - Date.now();
  if (diffMs <= 0) return '已到期';

  const totalMinutes = Math.max(1, Math.ceil(diffMs / 60000));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days >= 1) {
    return hours > 0 ? `剩余 ${days} 天 ${hours} 小时` : `剩余 ${days} 天`;
  }
  if (hours >= 1) {
    return minutes > 0 ? `剩余 ${hours} 小时 ${minutes} 分钟` : `剩余 ${hours} 小时`;
  }
  return `剩余 ${minutes} 分钟`;
}

export function formatBannedUntilDateTime(bannedUntil?: string | null): string {
  if (!bannedUntil) return '永久封禁';
  const ts = Date.parse(String(bannedUntil));
  if (!Number.isFinite(ts)) return '永久封禁';
  return new Date(ts).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function extractBanStatusFromRecord(
  record: Record<string, any> | AppUser | null | undefined
): AccountBanCheckResult {
  if (!record) {
    return { isBanned: false, reason: '', bannedUntil: null };
  }
  const raw = record as Record<string, any>;
  const status = String(raw.status || '').toLowerCase().trim();
  const isBannedFlag = raw.is_banned === true || raw.isBanned === true;
  const rawBanned =
    isBannedFlag ||
    status === 'frozen' ||
    status === 'banned' ||
    status === 'suspended' ||
    status === 'disabled';

  if (!rawBanned) {
    return { isBanned: false, reason: '', bannedUntil: null };
  }

  const rawUntil = raw.banned_until ?? raw.bannedUntil ?? null;
  const untilStr = rawUntil ? String(rawUntil).trim() : null;
  const parsedMs = untilStr ? Date.parse(untilStr) : NaN;
  const validUntil = untilStr && Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : null;

  // Timed ban has already expired -> allow access cleanly
  if (validUntil && parsedMs <= Date.now()) {
    return { isBanned: false, reason: '', bannedUntil: null };
  }

  const reason = String(
    raw.ban_reason ?? raw.banReason ?? raw.frozen_reason ?? raw.frozenReason ?? ''
  ).trim();

  return { isBanned: true, reason, bannedUntil: validUntil };
}

export function buildBannedMessage(
  prefix: string,
  reason?: string,
  bannedUntil?: string | null
): string {
  const parts: string[] = [];
  const cleanReason = String(reason || '').trim();
  if (cleanReason) {
    parts.push(`原因：${cleanReason}`);
  }
  if (bannedUntil) {
    parts.push(`解封时间：${formatBannedUntilDateTime(bannedUntil)}`);
  } else if (bannedUntil === null) {
    parts.push('封禁期限：永久封禁');
  }
  return parts.length > 0 ? `${prefix}（${parts.join('；')}）` : prefix;
}

export async function forceSignOutAndClearLocalSession(): Promise<void> {
  try {
    await supabase.auth.signOut();
  } catch (err) {
    console.warn('Force signOut failed:', err);
  }
  try {
    safeLocalStorage.removeItem('secret_reading_offline_user');
    safeLocalStorage.removeItem('local_mock_user');
    safeSessionStorage.removeItem('pending_redirect_short_id');
  } catch {
    // Ignore storage restriction errors in sandboxed iframes
  }
}

export function formatSupabaseAuthError(
  err: unknown,
  context: AuthErrorContext = 'login'
): string {
  if (err instanceof BannedAccountError) {
    return err.message;
  }

  const anyErr = err as {
    code?: string;
    message?: string;
    error_description?: string;
    status?: number;
  };

  const code = String(anyErr?.code || '').toLowerCase().trim();
  const rawMsg = String(anyErr?.message || anyErr?.error_description || err || '').trim();
  const combined = `${code} ${rawMsg}`.toLowerCase();

  // Already a Chinese user-facing message
  if (rawMsg && /[\u4e00-\u9fa5]/.test(rawMsg) && !combined.includes('failed to fetch')) {
    return rawMsg;
  }

  // Multi-identity link/unlink specific errors
  if (
    code === 'identity_already_exists' ||
    combined.includes('identity_already_exists') ||
    combined.includes('identity already exists') ||
    combined.includes('already linked to another user')
  ) {
    return '该第三方账号已绑定至其他欲衡阁账号，无法重复绑定；如需换绑请先在原账号解除绑定';
  }

  if (
    code === 'single_identity_not_deletable' ||
    combined.includes('single_identity_not_deletable') ||
    combined.includes('user must have at least one identity') ||
    combined.includes('minimum number of identities')
  ) {
    return '当前账号仅剩余唯一登录方式，为防止无法登录，系统禁止解除最后一个身份绑定';
  }

  if (
    code === 'manual_linking_disabled' ||
    combined.includes('manual linking is disabled') ||
    combined.includes('manual_linking_disabled')
  ) {
    return '云端认证尚未开启多身份手动绑定功能（Enable Manual Linking），请联系管理员检查 Supabase Auth 设置';
  }

  // OAuth user cancellation
  if (
    code === 'user_cancelled' ||
    combined.includes('popup-closed-by-user') ||
    combined.includes('user_canceled') ||
    combined.includes('canceled') ||
    combined.includes('cancelled')
  ) {
    if (context === 'register') return '您已取消第三方授权，未能完成注册';
    if (context === 'identity') return '您已取消授权，身份绑定未变更';
    return '您已关闭授权窗口，未能完成登录';
  }

  // OAuth / Redirect configuration
  if (
    combined.includes('redirect_uri') ||
    combined.includes('redirect url') ||
    combined.includes('requested path is invalid')
  ) {
    const currentOrigin =
      typeof window !== 'undefined' ? window.location.origin : 'https://yuhengge.vercel.app';
    return `OAuth 回调地址尚未加入授权白名单，请在 Supabase Redirect URLs 中配置：${currentOrigin}/**`;
  }

  if (combined.includes('provider is not enabled') || combined.includes('unsupported provider')) {
    return '该第三方登录渠道尚未在 Supabase 控制台启用，请改用邮箱密码或其他已启用渠道';
  }

  // Email & Password Auth exact mappings required by specification
  if (
    code === 'invalid_credentials' ||
    combined.includes('invalid login credentials') ||
    combined.includes('invalid_grant')
  ) {
    return '邮箱或密码错误，请核对后重试';
  }

  if (code === 'email_not_confirmed' || combined.includes('email not confirmed')) {
    return '该邮箱尚未完成验证码激活，请先在注册页获取 6 位验证码完成验证';
  }

  if (
    code === 'user_already_exists' ||
    code === 'email_exists' ||
    combined.includes('user already registered') ||
    combined.includes('already been registered') ||
    combined.includes('already registered') ||
    combined.includes('email address has already been registered')
  ) {
    if (context === 'change_email' || context === 'email_change_otp') {
      return '该邮箱已被其他账号注册占用，请更换未注册的电子邮箱';
    }
    if (context === 'identity') {
      return '该第三方账号对应的邮箱或身份已被其他账号占用，无法重复绑定';
    }
    return '该邮箱已注册，请直接登录；若曾通过第三方渠道登录，可点击「忘记密码？」设置独立密码';
  }

  if (
    code === 'same_email' ||
    combined.includes('same email') ||
    combined.includes('new email should be different')
  ) {
    return '新邮箱不能与当前绑定邮箱相同，请重新输入';
  }

  if (
    code === 'reauthentication_needed' ||
    combined.includes('reauthentication') ||
    combined.includes('session_not_found')
  ) {
    return '为了您的账号安全，更换绑定邮箱需要先退出并重新登录后再操作';
  }

  if (
    code === 'weak_password' ||
    combined.includes('password should contain at least') ||
    combined.includes('password should be at least') ||
    combined.includes('password is too short') ||
    combined.includes('password must be at least') ||
    combined.includes('password must contain')
  ) {
    return '密码不符合安全要求：需至少 6 位，且同时包含大写字母、小写字母、数字和特殊符号';
  }

  if (
    code === 'same_password' ||
    combined.includes('different from the old password')
  ) {
    return '新密码不能与当前密码相同，请重新设置';
  }

  if (
    code === 'over_email_send_rate_limit' ||
    code === 'over_request_rate_limit' ||
    anyErr?.status === 429 ||
    combined.includes('email rate limit exceeded') ||
    combined.includes('for security purposes, you can only request this after') ||
    combined.includes('rate limit') ||
    combined.includes('too many requests')
  ) {
    const waitMatch = rawMsg.match(/after\s+(\d+)\s+seconds?/i);
    if (waitMatch?.[1]) {
      return `发送过于频繁，请等待 ${waitMatch[1]} 秒后再试`;
    }
    return '发送验证码或请求过于频繁，请 60 秒后再试';
  }

  if (
    code === 'email_address_invalid' ||
    combined.includes('unable to validate email address') ||
    combined.includes('invalid email')
  ) {
    return '邮箱格式不正确，请核对后重试';
  }

  if (
    code === 'signup_disabled' ||
    code === 'email_provider_disabled' ||
    combined.includes('signups not allowed') ||
    combined.includes('email logins are disabled')
  ) {
    return '当前暂未开启邮箱注册或邮箱密码登录功能，请联系管理员检查认证配置';
  }

  if (code === 'user_banned' || combined.includes('user is banned')) {
    return '该账号已被封禁，无法操作';
  }

  if (
    code === 'otp_expired' ||
    code === 'otp_disabled' ||
    combined.includes('token has expired') ||
    combined.includes('expired or has already been used') ||
    combined.includes('token is invalid') ||
    combined.includes('invalid token') ||
    combined.includes('otp')
  ) {
    return context === 'register_otp' ||
      context === 'recovery_otp' ||
      context === 'email_change_otp'
      ? '验证码错误或已过期（有效期 10 分钟），请核对后重试或重新发送'
      : '验证信息已失效，请重新获取 6 位验证码后再试';
  }

  if (combined.includes('auth session missing')) {
    return '当前验证会话已过期，请重新获取 6 位验证码后再试';
  }

  if (
    isSupabaseTransientOrRateLimitError(err) ||
    combined.includes('failed to fetch') ||
    combined.includes('networkerror') ||
    combined.includes('network request failed') ||
    combined.includes('load failed') ||
    combined.includes('timeout') ||
    combined.includes('timed out') ||
    combined.includes('offline') ||
    combined.includes('err_internet_disconnected')
  ) {
    return '网络连接异常，请检查网络状态后重试';
  }

  if (context === 'register') return '发送注册验证码失败，请检查填写信息后重试';
  if (context === 'register_otp') return '注册验证码校验失败，请核对 6 位验证码后重试';
  if (context === 'forgot') return '重置验证码发送失败，请稍后重试';
  if (context === 'recovery_otp') return '验证码核验或重置密码失败，请重新尝试';
  if (context === 'recovery' || context === 'change_password') {
    return '修改密码失败，请确认新密码符合强密码规则后重试';
  }
  if (context === 'change_email') return '发送换绑邮箱验证码失败，请核对邮箱后稍后重试';
  if (context === 'email_change_otp') return '换绑邮箱验证码校验失败，请核对 6 位验证码后重试';
  if (context === 'oauth') return '第三方授权登录失败，请稍后重试';
  if (context === 'identity') return '账号身份绑定状态更新失败，请稍后重试';
  return '登录失败，请核对信息或稍后重试';
}

/**
 * Pre-registration same-email ban check:
 * Queries `check_email_ban_status` RPC first (zero-PII SECURITY DEFINER),
 * and falls back to querying `users` if RPC is not deployed yet.
 */
export async function checkPreRegisterEmailBan(
  rawEmail: string
): Promise<AccountBanCheckResult> {
  const email = normalizeEmail(rawEmail);
  if (!email) return { isBanned: false, reason: '', bannedUntil: null };

  try {
    const { data, error } = await supabase.rpc('check_email_ban_status', {
      p_email: email,
    });
    if (!error && data && typeof data === 'object') {
      const rpcRes = data as {
        is_banned?: boolean;
        reason?: string | null;
        banned_until?: string | null;
      };
      const until = rpcRes.banned_until ? String(rpcRes.banned_until) : null;
      if (rpcRes.is_banned && !isTimedBanExpired(until)) {
        return {
          isBanned: true,
          reason: String(rpcRes.reason || '').trim(),
          bannedUntil: until,
        };
      }
      return { isBanned: false, reason: '', bannedUntil: null };
    }
    if (error && !isRpcMissingError(error)) {
      console.warn('Pre-register RPC ban check failed:', error);
    }
  } catch (err) {
    console.warn('Pre-register RPC ban check error:', err);
  }

  // Fallback direct query on users table if anonymous read is permitted
  try {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .ilike('email', escapePostgrestLike(email));

    if (!error && Array.isArray(data)) {
      for (const row of data) {
        if (normalizeEmail(row?.email) !== email) continue;
        const ban = extractBanStatusFromRecord(row);
        if (ban.isBanned) {
          return ban;
        }
      }
    }
  } catch {
    // Expected when anon SELECT on users is blocked by RLS; post-auth dual check enforces ban
  }

  return { isBanned: false, reason: '', bannedUntil: null };
}

/**
 * Post-authentication mandatory dual-dimension ban check (UID + normalized email).
 * Auto-releases expired timed bans via RPC, and signs out immediately if any active ban exists.
 */
export async function verifyAuthenticatedAccountNotBanned(
  authUser: Pick<SupabaseAuthUser, 'id' | 'email'>
): Promise<AccountBanCheckResult> {
  const uid = String(authUser?.id || '').trim();
  const email = normalizeEmail(authUser?.email);

  if (!uid && !email) {
    return { isBanned: false, reason: '', bannedUntil: null };
  }

  // 1. Authoritative server-side RPC check (also auto-releases expired timed bans)
  try {
    const { data, error } = await supabase.rpc('check_account_ban_status');
    if (!error && data && typeof data === 'object') {
      const rpcRes = data as {
        is_banned?: boolean;
        reason?: string | null;
        banned_until?: string | null;
      };
      const until = rpcRes.banned_until ? String(rpcRes.banned_until) : null;
      if (rpcRes.is_banned && !isTimedBanExpired(until)) {
        return {
          isBanned: true,
          reason: String(rpcRes.reason || '').trim(),
          bannedUntil: until,
        };
      }
    } else if (error && !isRpcMissingError(error)) {
      console.warn('check_account_ban_status RPC warning:', error);
    }
  } catch (err) {
    console.warn('check_account_ban_status RPC error:', err);
  }

  // 2. Direct dual-dimension query across `users` (by id, auth_id, and normalized email)
  const queries: Promise<Record<string, any>[]>[] = [];

  if (uid) {
    queries.push(
      Promise.resolve(
        supabase
          .from('users')
          .select('*')
          .eq('id', uid)
      ).then(({ data, error }) => {
        if (error) throw error;
        return (data || []) as Record<string, any>[];
      })
    );

    queries.push(
      Promise.resolve(
        supabase
          .from('users')
          .select('*')
          .eq('auth_id', uid)
      ).then(({ data, error }) => {
        if (error) throw error;
        return (data || []) as Record<string, any>[];
      })
    );
  }

  if (email) {
    queries.push(
      Promise.resolve(
        supabase
          .from('users')
          .select('*')
          .ilike('email', escapePostgrestLike(email))
      ).then(({ data, error }) => {
        if (error) throw error;
        return ((data || []) as Record<string, any>[]).filter(
          (row) => normalizeEmail(row?.email) === email
        );
      })
    );
  }

  const results = await Promise.all(queries);
  const seenIds = new Set<string>();

  for (const rows of results) {
    for (const row of rows) {
      const rowKey = String(row?.id || '');
      if (rowKey && seenIds.has(rowKey)) continue;
      if (rowKey) seenIds.add(rowKey);

      const ban = extractBanStatusFromRecord(row);
      if (ban.isBanned) {
        return ban;
      }
    }
  }

  return { isBanned: false, reason: '', bannedUntil: null };
}

/**
 * Verifies dual-dimension ban status BEFORE claiming/returning the AppUser profile.
 * If actively banned on UID or normalized email, signs out immediately and throws BannedAccountError.
 */
export async function verifyAndClaimAuthenticatedProfile(
  authUser: SupabaseAuthUser
): Promise<AppUser> {
  const normalizedEmail = normalizeEmail(authUser.email);

  const preClaimBan = await verifyAuthenticatedAccountNotBanned(authUser);
  if (preClaimBan.isBanned) {
    await forceSignOutAndClearLocalSession();
    throw new BannedAccountError(
      buildBannedMessage('该账号或其关联邮箱已被封禁，无法登录', preClaimBan.reason, preClaimBan.bannedUntil),
      preClaimBan.reason,
      normalizedEmail,
      preClaimBan.bannedUntil ?? null
    );
  }

  const profile = await claimOrCreateUserProfile();
  if (profile.isDeactivated || profile.status === 'deactivated') {
    await forceSignOutAndClearLocalSession();
    throw new Error('该账号已完成永久注销，无法登录使用');
  }
  const postClaimBan = extractBanStatusFromRecord(profile);
  if (postClaimBan.isBanned) {
    await forceSignOutAndClearLocalSession();
    throw new BannedAccountError(
      buildBannedMessage('您的账号已被封禁冻结，系统已自动退出登录', postClaimBan.reason, postClaimBan.bannedUntil),
      postClaimBan.reason,
      normalizedEmail || normalizeEmail(profile.email),
      postClaimBan.bannedUntil ?? null
    );
  }

  return profile;
}

export async function signInWithEmailPassword(
  rawEmail: string,
  password: string
): Promise<{ session: Session; profile: AppUser }> {
  const email = normalizeEmail(rawEmail);
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    throw new Error(formatSupabaseAuthError(error, 'login'));
  }

  if (!data.session?.user) {
    throw new Error('登录未返回有效会话，请重试');
  }

  const profile = await verifyAndClaimAuthenticatedProfile(data.session.user);
  return { session: data.session, profile };
}

export async function registerWithEmailPassword(params: {
  email: string;
  password: string;
  username?: string;
}): Promise<EmailSignUpResult> {
  const email = normalizeEmail(params.email);
  const cleanUsername = String(params.username || '').trim();

  if (!isValidEmailFormat(email)) {
    throw new Error('请输入正确的电子邮箱格式');
  }

  const passwordErr = getStrongPasswordError(params.password);
  if (passwordErr) {
    throw new Error(passwordErr);
  }

  // 1. Pre-registration same-email ban check
  const preBan = await checkPreRegisterEmailBan(email);
  if (preBan.isBanned) {
    throw new BannedAccountError(
      buildBannedMessage('该邮箱关联账号已被封禁，无法注册', preBan.reason, preBan.bannedUntil),
      preBan.reason,
      email,
      preBan.bannedUntil ?? null
    );
  }

  // 2. Call Supabase signUp with normalized email & optional username metadata (triggers 6-digit OTP email)
  const metadata: Record<string, string> = {};
  if (cleanUsername) {
    metadata.username = cleanUsername;
    metadata.full_name = cleanUsername;
  }

  const { data, error } = await supabase.auth.signUp({
    email,
    password: params.password,
    options: {
      emailRedirectTo: getEmailAuthRedirectUrl(),
      data: metadata,
    },
  });

  if (error) {
    throw new Error(formatSupabaseAuthError(error, 'register'));
  }

  // Supabase obfuscates duplicate emails when confirmation is enabled by returning empty identities
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new Error(
      '该邮箱已注册，请直接登录；若曾使用 Google 登录，可点击「忘记密码？」设置独立密码'
    );
  }

  // 3. Fallback when auto-confirm is enabled: enforce mandatory dual-dimension ban check immediately
  if (data.session?.user) {
    try {
      const profile = await verifyAndClaimAuthenticatedProfile(data.session.user);
      return {
        email,
        needsEmailConfirmation: false,
        session: data.session,
        profile,
      };
    } catch (err) {
      if (err instanceof BannedAccountError) {
        throw new BannedAccountError(
          buildBannedMessage('该邮箱关联账号已被封禁，无法注册', err.reason, err.bannedUntil),
          err.reason,
          email,
          err.bannedUntil
        );
      }
      throw err;
    }
  }

  return {
    email,
    needsEmailConfirmation: true,
    session: null,
    profile: null,
  };
}

export async function resendSignUpOtp(rawEmail: string): Promise<string> {
  const email = normalizeEmail(rawEmail);
  if (!isValidEmailFormat(email)) {
    throw new Error('请输入正确的电子邮箱格式');
  }

  const preBan = await checkPreRegisterEmailBan(email);
  if (preBan.isBanned) {
    throw new BannedAccountError(
      buildBannedMessage('该邮箱关联账号已被封禁，无法发送验证码', preBan.reason, preBan.bannedUntil),
      preBan.reason,
      email,
      preBan.bannedUntil ?? null
    );
  }

  const { error } = await supabase.auth.resend({
    type: 'signup',
    email,
    options: {
      emailRedirectTo: getEmailAuthRedirectUrl(),
    },
  });

  if (error) {
    throw new Error(formatSupabaseAuthError(error, 'register_otp'));
  }
  return email;
}

export async function verifySignUpOtp(params: {
  email: string;
  token: string;
}): Promise<{ session: Session; profile: AppUser }> {
  const email = normalizeEmail(params.email);
  const token = String(params.token || '').trim();

  if (!isValidEmailFormat(email)) {
    throw new Error('邮箱地址无效，请返回上一步重新输入');
  }
  if (!isValidOtpCode(token)) {
    throw new Error('请输入完整的 6 位数字验证码');
  }

  const preBan = await checkPreRegisterEmailBan(email);
  if (preBan.isBanned) {
    throw new BannedAccountError(
      buildBannedMessage('该邮箱关联账号已被封禁，无法完成注册', preBan.reason, preBan.bannedUntil),
      preBan.reason,
      email,
      preBan.bannedUntil ?? null
    );
  }

  const { data, error } = await supabase.auth.verifyOtp({
    email,
    token,
    type: 'signup',
  });

  if (error) {
    throw new Error(formatSupabaseAuthError(error, 'register_otp'));
  }

  let session = data.session;
  if (!session?.user) {
    const { data: sessionData } = await supabase.auth.getSession();
    session = sessionData.session;
  }

  if (!session?.user) {
    throw new Error('验证码已核验，但未能建立有效会话，请尝试使用邮箱密码登录');
  }

  const profile = await verifyAndClaimAuthenticatedProfile(session.user);
  return { session, profile };
}

export async function sendPasswordResetEmail(rawEmail: string): Promise<string> {
  const email = normalizeEmail(rawEmail);
  if (!isValidEmailFormat(email)) {
    throw new Error('请输入正确的电子邮箱格式');
  }

  // Block banned emails BEFORE sending any recovery OTP
  const preBan = await checkPreRegisterEmailBan(email);
  if (preBan.isBanned) {
    throw new BannedAccountError(
      buildBannedMessage('该邮箱关联账号已被封禁，无法重置密码', preBan.reason, preBan.bannedUntil),
      preBan.reason,
      email,
      preBan.bannedUntil ?? null
    );
  }

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: getEmailAuthRedirectUrl(),
  });
  if (error) {
    throw new Error(formatSupabaseAuthError(error, 'forgot'));
  }
  return email;
}

export async function verifyRecoveryOtpAndResetPassword(params: {
  email: string;
  token: string;
  newPassword: string;
  alreadyVerified?: boolean;
  onOtpVerified?: () => void;
}): Promise<void> {
  const email = normalizeEmail(params.email);
  const token = String(params.token || '').trim();

  if (!isValidEmailFormat(email)) {
    throw new Error('请输入正确的电子邮箱格式');
  }
  if (!params.alreadyVerified && !isValidOtpCode(token)) {
    throw new Error('请输入完整的 6 位数字验证码');
  }

  const passwordErr = getStrongPasswordError(params.newPassword);
  if (passwordErr) {
    throw new Error(passwordErr);
  }

  const preBan = await checkPreRegisterEmailBan(email);
  if (preBan.isBanned) {
    throw new BannedAccountError(
      buildBannedMessage('该邮箱关联账号已被封禁，无法重置密码', preBan.reason, preBan.bannedUntil),
      preBan.reason,
      email,
      preBan.bannedUntil ?? null
    );
  }

  beginOtpRecoveryFlow();
  try {
    let sessionUser: SupabaseAuthUser | null = null;

    if (params.alreadyVerified) {
      const { data: sessionData } = await supabase.auth.getSession();
      sessionUser = sessionData.session?.user ?? null;
    }

    if (!sessionUser) {
      const { data, error } = await supabase.auth.verifyOtp({
        email,
        token,
        type: 'recovery',
      });
      if (error) {
        throw new Error(formatSupabaseAuthError(error, 'recovery_otp'));
      }
      sessionUser = data.session?.user ?? data.user ?? null;
      if (!sessionUser) {
        const { data: sessionData } = await supabase.auth.getSession();
        sessionUser = sessionData.session?.user ?? null;
      }
    }

    if (!sessionUser) {
      throw new Error('重置密码验证已失效，请重新获取 6 位验证码');
    }

    // Dual-dimension ban check after OTP verification
    const banStatus = await verifyAuthenticatedAccountNotBanned(sessionUser);
    if (banStatus.isBanned) {
      await forceSignOutAndClearLocalSession();
      throw new BannedAccountError(
        buildBannedMessage('该邮箱关联账号已被封禁，无法重置密码', banStatus.reason, banStatus.bannedUntil),
        banStatus.reason,
        email,
        banStatus.bannedUntil ?? null
      );
    }

    params.onOtpVerified?.();

    const { error: updateErr } = await supabase.auth.updateUser({
      password: params.newPassword,
    });
    if (updateErr) {
      throw new Error(formatSupabaseAuthError(updateErr, 'recovery'));
    }

    // Clear recovery session cleanly so user signs in fresh with the new password
    await forceSignOutAndClearLocalSession();
  } finally {
    endOtpRecoveryFlow();
  }
}

export async function updateAccountPassword(newPassword: string): Promise<void> {
  const passwordErr = getStrongPasswordError(newPassword);
  if (passwordErr) {
    throw new Error(passwordErr);
  }

  const { error } = await supabase.auth.updateUser({
    password: newPassword,
  });
  if (error) {
    throw new Error(formatSupabaseAuthError(error, 'change_password'));
  }
}

async function assertTargetEmailAvailableAndNotBanned(params: {
  email: string;
  currentAuthUid?: string;
  currentProfileUid?: string;
  banPrefix: string;
}): Promise<void> {
  const email = normalizeEmail(params.email);
  if (!email) return;

  // 1. Pre-check ban status (same RPC + fallback as registration)
  const preBan = await checkPreRegisterEmailBan(email);
  if (preBan.isBanned) {
    throw new BannedAccountError(
      buildBannedMessage(params.banPrefix, preBan.reason, preBan.bannedUntil),
      preBan.reason,
      email,
      preBan.bannedUntil ?? null
    );
  }

  // 2. Authoritative RPC check across public.users + auth.users if deployed
  try {
    const { data, error } = await supabase.rpc('check_email_change_availability', {
      p_email: email,
    });
    if (!error && data && typeof data === 'object') {
      const rpcRes = data as {
        is_banned?: boolean;
        reason?: string | null;
        banned_until?: string | null;
        is_registered?: boolean;
      };
      const until = rpcRes.banned_until ? String(rpcRes.banned_until) : null;
      if (rpcRes.is_banned && !isTimedBanExpired(until)) {
        throw new BannedAccountError(
          buildBannedMessage(params.banPrefix, String(rpcRes.reason || '').trim(), until),
          String(rpcRes.reason || '').trim(),
          email,
          until
        );
      }
      if (rpcRes.is_registered) {
        throw new Error('该邮箱已被其他账号注册占用，请更换未注册的电子邮箱');
      }
    } else if (error && !isRpcMissingError(error)) {
      console.warn('check_email_change_availability RPC warning:', error);
    }
  } catch (err) {
    if (err instanceof BannedAccountError) throw err;
    if (err instanceof Error && err.message.includes('已被其他账号注册占用')) {
      throw err;
    }
  }

  // 3. Direct users table check (works immediately as authenticated user)
  const { data: matchedRows, error: queryErr } = await supabase
    .from('users')
    .select('id, auth_id, email, status, is_banned, ban_reason, banned_until')
    .ilike('email', escapePostgrestLike(email));

  if (!queryErr && Array.isArray(matchedRows)) {
    const matching = matchedRows.filter(
      (row) =>
        normalizeEmail(row?.email) === email &&
        String(row?.status || '').toLowerCase() !== 'deactivated'
    );

    for (const row of matching) {
      const ban = extractBanStatusFromRecord(row);
      if (ban.isBanned) {
        throw new BannedAccountError(
          buildBannedMessage(params.banPrefix, ban.reason, ban.bannedUntil),
          ban.reason,
          email,
          ban.bannedUntil ?? null
        );
      }
    }

    const occupiedByOther = matching.some((row) => {
      const rowId = String(row?.id || '').trim();
      const rowAuthId = String(row?.auth_id || '').trim();
      const isSameProfile =
        (params.currentProfileUid && rowId === params.currentProfileUid) ||
        (params.currentAuthUid && (rowId === params.currentAuthUid || rowAuthId === params.currentAuthUid));
      return !isSameProfile;
    });

    if (occupiedByOther) {
      throw new Error('该邮箱已被其他账号注册占用，请更换未注册的电子邮箱');
    }
  }
}

export async function requestEmailChange(params: {
  newEmail: string;
  currentEmail?: string | null;
  currentProfileUid?: string;
}): Promise<string> {
  const email = normalizeEmail(params.newEmail);
  const currentEmail = normalizeEmail(params.currentEmail);

  if (!isValidEmailFormat(email)) {
    throw new Error('请输入正确的电子邮箱格式');
  }
  if (currentEmail && email === currentEmail) {
    throw new Error('新邮箱不能与当前绑定邮箱相同，请重新输入');
  }

  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userData.user) {
    throw new Error('当前登录状态已失效，请重新登录后再换绑邮箱');
  }

  const currentBan = await verifyAuthenticatedAccountNotBanned(userData.user);
  if (currentBan.isBanned) {
    await forceSignOutAndClearLocalSession();
    throw new BannedAccountError(
      buildBannedMessage('您的账号当前处于封禁状态，已强制退出登录', currentBan.reason, currentBan.bannedUntil),
      currentBan.reason,
      normalizeEmail(userData.user.email),
      currentBan.bannedUntil ?? null
    );
  }

  if (normalizeEmail(userData.user.email) === email) {
    throw new Error('新邮箱不能与当前绑定邮箱相同，请重新输入');
  }

  // Enforce normalized email ban check + duplicate registration check BEFORE calling updateUser
  await assertTargetEmailAvailableAndNotBanned({
    email,
    currentAuthUid: userData.user.id,
    currentProfileUid: params.currentProfileUid,
    banPrefix: '该邮箱关联账号已被封禁，无法换绑',
  });

  const { error } = await supabase.auth.updateUser(
    { email },
    { emailRedirectTo: getEmailAuthRedirectUrl() }
  );

  if (error) {
    throw new Error(formatSupabaseAuthError(error, 'change_email'));
  }

  return email;
}

export async function verifyEmailChangeOtp(params: {
  newEmail: string;
  token: string;
  currentProfileUid?: string;
}): Promise<{
  email: string;
  completed: boolean;
  pendingOldEmailConfirmation: boolean;
}> {
  const email = normalizeEmail(params.newEmail);
  const token = String(params.token || '').trim();

  if (!isValidEmailFormat(email)) {
    throw new Error('新邮箱格式无效，请返回上一步重新输入');
  }
  if (!isValidOtpCode(token)) {
    throw new Error('请输入完整的 6 位数字验证码');
  }

  const { data: currentUserData } = await supabase.auth.getUser();
  await assertTargetEmailAvailableAndNotBanned({
    email,
    currentAuthUid: currentUserData.user?.id,
    currentProfileUid: params.currentProfileUid,
    banPrefix: '该邮箱关联账号已被封禁，无法完成换绑',
  });

  const { data, error } = await supabase.auth.verifyOtp({
    email,
    token,
    type: 'email_change',
  });

  if (error) {
    throw new Error(formatSupabaseAuthError(error, 'email_change_otp'));
  }

  const authUser = data.session?.user ?? data.user ?? (await supabase.auth.getUser()).data.user;
  if (!authUser) {
    throw new Error('验证码已核验，但未能获取账号会话，请刷新页面后确认');
  }

  const postBan = await verifyAuthenticatedAccountNotBanned({
    id: authUser.id,
    email,
  });
  if (postBan.isBanned) {
    await forceSignOutAndClearLocalSession();
    throw new BannedAccountError(
      buildBannedMessage('该账号或新绑定邮箱存在封禁记录，系统已自动退出登录', postBan.reason, postBan.bannedUntil),
      postBan.reason,
      email,
      postBan.bannedUntil ?? null
    );
  }

  const updatedEmail = normalizeEmail(authUser.email);
  const pendingNewEmail = normalizeEmail(
    (authUser as { new_email?: string | null }).new_email
  );
  const completed = updatedEmail === email;
  const pendingOldEmailConfirmation = !completed && pendingNewEmail === email;

  return {
    email: completed ? updatedEmail : email,
    completed,
    pendingOldEmailConfirmation,
  };
}

export interface AccountIdentityInfo {
  id: string;
  identityId: string;
  provider: string;
  providerLabel: string;
  email?: string;
  displayName?: string;
  avatarUrl?: string;
  createdAt?: string;
  lastSignInAt?: string;
  raw: UserIdentity;
}

function mapSupabaseIdentity(identity: UserIdentity): AccountIdentityInfo {
  const data = (identity.identity_data || {}) as Record<string, unknown>;
  const customClaims =
    data.custom_claims && typeof data.custom_claims === 'object'
      ? (data.custom_claims as Record<string, unknown>)
      : undefined;
  const provider = String(identity.provider || '').toLowerCase().trim() || 'unknown';
  const email = normalizeEmail(
    typeof data.email === 'string' ? data.email : undefined
  );
  const displayName = String(
    data.full_name ||
      data.name ||
      data.preferred_username ||
      data.user_name ||
      customClaims?.global_name ||
      ''
  ).trim();
  const avatarRaw =
    typeof data.avatar_url === 'string'
      ? data.avatar_url
      : typeof data.picture === 'string'
        ? data.picture
        : '';
  const avatarUrl = avatarRaw.trim();

  return {
    id: identity.id,
    identityId: identity.identity_id || identity.id,
    provider,
    providerLabel: getOAuthProviderLabel(provider),
    email: email || undefined,
    displayName: displayName || undefined,
    avatarUrl: avatarUrl || undefined,
    createdAt: identity.created_at,
    lastSignInAt: identity.last_sign_in_at,
    raw: identity,
  };
}

export async function signInWithProviderAndVerify(
  provider: OAuthProviderId
): Promise<AppUser | null> {
  const session = await signInWithOAuthProvider(provider);
  if (!session?.user) {
    return null;
  }
  return await verifyAndClaimAuthenticatedProfile(session.user);
}

export async function signInWithGoogleAndVerify(): Promise<AppUser | null> {
  return await signInWithProviderAndVerify('google');
}

export async function getAccountIdentities(): Promise<{
  authUser: SupabaseAuthUser;
  identities: AccountIdentityInfo[];
}> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    throw new Error('未能获取当前账号身份信息，请重新登录后重试');
  }
  const rawIdentities = Array.isArray(data.user.identities) ? data.user.identities : [];
  return {
    authUser: data.user,
    identities: rawIdentities.map(mapSupabaseIdentity),
  };
}

export async function linkAccountIdentity(provider: OAuthProviderId): Promise<{
  completedImmediately: boolean;
  identities: AccountIdentityInfo[];
}> {
  const { authUser, identities: existing } = await getAccountIdentities();
  const banCheck = await verifyAuthenticatedAccountNotBanned(authUser);
  if (banCheck.isBanned) {
    await forceSignOutAndClearLocalSession();
    throw new BannedAccountError(
      buildBannedMessage('您的账号当前处于封禁状态，已强制退出登录', banCheck.reason, banCheck.bannedUntil),
      banCheck.reason,
      normalizeEmail(authUser.email),
      banCheck.bannedUntil ?? null
    );
  }

  if (existing.some((item) => item.provider === provider)) {
    throw new Error(`您当前账号已绑定 ${getOAuthProviderLabel(provider)} 身份，无需重复绑定`);
  }

  try {
    const session = await linkOAuthIdentity(provider);
    if (!session) {
      return {
        completedImmediately: false,
        identities: existing,
      };
    }
    const refreshed = await getAccountIdentities();
    return {
      completedImmediately: true,
      identities: refreshed.identities,
    };
  } catch (err) {
    throw new Error(formatSupabaseAuthError(err, 'identity'));
  }
}

export async function unlinkAccountIdentity(
  identity: UserIdentity
): Promise<AccountIdentityInfo[]> {
  const { identities } = await getAccountIdentities();

  if (identities.length <= 1) {
    throw new Error(
      '当前账号仅剩余唯一登录方式，为防止账号无法登录，禁止解除最后一个身份绑定。请先绑定其他渠道后再尝试解绑。'
    );
  }

  const targetStillExists = identities.some(
    (item) =>
      item.identityId === identity.identity_id ||
      item.id === identity.id ||
      (item.provider === identity.provider && item.raw.identity_id === identity.identity_id)
  );
  if (!targetStillExists) {
    return identities;
  }

  const { error } = await supabase.auth.unlinkIdentity(identity);
  if (error) {
    throw new Error(formatSupabaseAuthError(error, 'identity'));
  }

  const refreshed = await getAccountIdentities();
  return refreshed.identities;
}

export { mapRowToAppUser };
