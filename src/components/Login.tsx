import React, { useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { safeLocalStorage } from '../utils/safeStorage';
import { detectPlatformEnvironment } from '../utils/platform';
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
  registerWithEmailPassword,
  resendSignUpOtp,
  sendPasswordResetEmail,
  signInWithEmailPassword,
  signInWithProviderAndVerify,
  updateAccountPassword,
  verifyRecoveryOtpAndResetPassword,
  verifySignUpOtp,
} from '../lib/authService';
import type { OAuthProviderId } from '../lib/supabase';
import { useOverlayBackHandler } from '../utils/backNavigation';
import AuthSecurityRulesNotice from './AuthSecurityRulesNotice';
import DownloadCenterButton from './DownloadCenterButton';
import DownloadCenterModal from './DownloadCenterModal';
import { OAUTH_PROVIDERS_CONFIG, ProviderBrandIcon } from './OAuthProviderIcons';
import OtpCodeInput from './OtpCodeInput';
import PasswordPolicyChecklist from './PasswordPolicyChecklist';

import type { AppUser } from '../types';

export type AuthViewMode = 'login' | 'register' | 'forgot' | 'recovery';

export interface AuthBanNotice {
  message: string;
  reason?: string;
  bannedUntil?: string | null;
  email?: string;
}

interface LoginProps {
  onNavigate: (route: string) => void;
  onSuccess: (verifiedProfile?: AppUser) => void;
  initialMode?: AuthViewMode;
  banNotice?: AuthBanNotice | null;
  onBanBlocked?: (notice: AuthBanNotice) => void;
  onClearBanNotice?: () => void;
  onRecoveryComplete?: () => void;
}

export default function Login({
  onNavigate,
  onSuccess,
  initialMode = 'login',
  banNotice = null,
  onBanBlocked,
  onClearBanNotice,
  onRecoveryComplete,
}: LoginProps) {
  const [mode, setMode] = useState<AuthViewMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [username, setUsername] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [touchedEmail, setTouchedEmail] = useState(false);
  const [touchedPassword, setTouchedPassword] = useState(false);
  const [touchedConfirmPassword, setTouchedConfirmPassword] = useState(false);

  // Two-step signup OTP state
  const [registerStep, setRegisterStep] = useState<'form' | 'otp'>('form');
  const [pendingRegisterEmail, setPendingRegisterEmail] = useState('');
  const [registerOtpCode, setRegisterOtpCode] = useState('');
  const [registerCooldown, setRegisterCooldown] = useState(0);

  // Two-step forgot password OTP state
  const [forgotStep, setForgotStep] = useState<'request' | 'verify'>('request');
  const [pendingForgotEmail, setPendingForgotEmail] = useState('');
  const [forgotOtpCode, setForgotOtpCode] = useState('');
  const [forgotCooldown, setForgotCooldown] = useState(0);
  const [recoveryOtpVerifiedForEmail, setRecoveryOtpVerifiedForEmail] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [resendingOtp, setResendingOtp] = useState(false);
  const [oauthLoadingProvider, setOauthLoadingProvider] = useState<OAuthProviderId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [localBanNotice, setLocalBanNotice] = useState<AuthBanNotice | null>(null);
  const [showBanModal, setShowBanModal] = useState(false);
  const [showDownloadModal, setShowDownloadModal] = useState(false);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (registerCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setRegisterCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [registerCooldown]);

  useEffect(() => {
    if (forgotCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setForgotCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [forgotCooldown]);

  useEffect(() => {
    if (banNotice) {
      setLocalBanNotice(banNotice);
      setShowBanModal(true);
      setError(banNotice.message);
      setSuccessNotice(null);
    }
  }, [banNotice]);

  const activeBanNotice = banNotice || localBanNotice;
  const isBusy = submitting || Boolean(oauthLoadingProvider) || resendingOtp;

  useOverlayBackHandler(showBanModal && Boolean(activeBanNotice), () => setShowBanModal(false), {
    closeOnEscape: true,
  });
  useOverlayBackHandler(mode === 'register' && registerStep === 'otp', () => {
    if (!isBusy) {
      setRegisterStep('form');
      setRegisterOtpCode('');
      clearFeedback();
    }
  }, { closeOnEscape: true });
  useOverlayBackHandler(mode === 'forgot', () => {
    if (!isBusy) {
      if (forgotStep === 'verify') {
        if (recoveryOtpVerifiedForEmail) {
          void forceSignOutAndClearLocalSession();
        }
        setForgotStep('request');
        setForgotOtpCode('');
        setRecoveryOtpVerifiedForEmail(null);
        setPassword('');
        setConfirmPassword('');
        clearFeedback();
      } else {
        switchMode('login');
      }
    }
  }, {
    closeOnEscape: true,
  });

  const platformInfo = useMemo(() => detectPlatformEnvironment(), []);
  const isNativePlatform = useMemo(() => {
    try {
      return Capacitor.isNativePlatform();
    } catch {
      return platformInfo.isNativeApp;
    }
  }, [platformInfo.isNativeApp]);
  const isIOSStandalonePWA =
    !isNativePlatform && platformInfo.isPWAStandalone && platformInfo.visitorOS === 'ios';

  const normalizedEmail = useMemo(() => normalizeEmail(email), [email]);

  const emailFieldError = useMemo(() => {
    if (mode === 'recovery' || !touchedEmail) return null;
    if (!normalizedEmail) return '请输入邮箱地址';
    if (!isValidEmailFormat(normalizedEmail)) return '请输入有效的电子邮箱格式';
    return null;
  }, [mode, touchedEmail, normalizedEmail]);

  const passwordFieldError = useMemo(() => {
    if ((mode === 'forgot' && forgotStep === 'request') || !touchedPassword) return null;
    if (!password) return '请输入密码';
    if (mode === 'login') {
      return password.length < 6 ? '密码长度至少为 6 位字符' : null;
    }
    return getStrongPasswordError(password);
  }, [mode, forgotStep, touchedPassword, password]);

  const confirmPasswordFieldError = useMemo(() => {
    const needsConfirm =
      (mode === 'register' && registerStep === 'form') ||
      (mode === 'forgot' && forgotStep === 'verify') ||
      mode === 'recovery';
    if (!needsConfirm || !touchedConfirmPassword) return null;
    if (!confirmPassword) return '请再次输入密码以确认';
    if (confirmPassword !== password) return '两次输入的密码不一致';
    return null;
  }, [mode, registerStep, forgotStep, touchedConfirmPassword, confirmPassword, password]);

  const clearFeedback = () => {
    setError(null);
    setSuccessNotice(null);
    setLocalBanNotice(null);
    setShowBanModal(false);
    onClearBanNotice?.();
  };

  const switchMode = (nextMode: AuthViewMode) => {
    if (isBusy) return;
    if (recoveryOtpVerifiedForEmail) {
      void forceSignOutAndClearLocalSession();
    }
    setMode(nextMode);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    setTouchedPassword(false);
    setTouchedConfirmPassword(false);
    setRegisterStep('form');
    setRegisterOtpCode('');
    setForgotStep('request');
    setForgotOtpCode('');
    setRecoveryOtpVerifiedForEmail(null);
    clearFeedback();
    if (nextMode === 'login' && initialMode === 'register') {
      onNavigate('login');
    }
  };

  const handleBannedException = (err: BannedAccountError) => {
    const notice: AuthBanNotice = {
      message: err.message,
      reason: err.reason || undefined,
      bannedUntil: err.bannedUntil ?? null,
      email: err.email || normalizedEmail,
    };
    setLocalBanNotice(notice);
    setError(err.message);
    setShowBanModal(true);
    onBanBlocked?.(notice);
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    setTouchedEmail(true);
    setTouchedPassword(true);
    clearFeedback();

    if (!normalizedEmail || !isValidEmailFormat(normalizedEmail)) {
      setError('请输入正确的电子邮箱地址');
      return;
    }
    if (!password || password.length < 6) {
      setError('密码长度至少为 6 位字符');
      return;
    }

    setSubmitting(true);
    try {
      safeLocalStorage.removeItem('local_mock_user');
      const { profile } = await signInWithEmailPassword(normalizedEmail, password);
      onSuccess(profile);
    } catch (err) {
      if (err instanceof BannedAccountError) {
        handleBannedException(err);
      } else {
        setError(formatSupabaseAuthError(err, 'login'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailRegisterStepOne = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    setTouchedEmail(true);
    setTouchedPassword(true);
    setTouchedConfirmPassword(true);
    clearFeedback();

    if (!normalizedEmail || !isValidEmailFormat(normalizedEmail)) {
      setError('请输入正确的电子邮箱地址');
      return;
    }
    const strongErr = getStrongPasswordError(password);
    if (strongErr) {
      setError(strongErr);
      return;
    }
    if (password !== confirmPassword) {
      setError('两次输入的密码不一致，请重新核对');
      return;
    }

    setSubmitting(true);
    try {
      safeLocalStorage.removeItem('local_mock_user');
      const result = await registerWithEmailPassword({
        email: normalizedEmail,
        password,
        username: username.trim() || undefined,
      });

      if (result.needsEmailConfirmation) {
        setPendingRegisterEmail(result.email);
        setRegisterOtpCode('');
        setRegisterStep('otp');
        setRegisterCooldown(60);
        setSuccessNotice(
          `6 位数字验证码已发送至 ${result.email}（有效期 10 分钟），请输入验证码完成账号激活`
        );
      } else {
        onSuccess(result.profile || undefined);
      }
    } catch (err) {
      if (err instanceof BannedAccountError) {
        handleBannedException(err);
      } else {
        setError(formatSupabaseAuthError(err, 'register'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyRegisterOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    const targetEmail = pendingRegisterEmail || normalizedEmail;
    clearFeedback();

    if (!isValidOtpCode(registerOtpCode)) {
      setError('请输入完整的 6 位数字验证码');
      return;
    }

    setSubmitting(true);
    try {
      safeLocalStorage.removeItem('local_mock_user');
      const { profile } = await verifySignUpOtp({
        email: targetEmail,
        token: registerOtpCode,
      });
      setPassword('');
      setConfirmPassword('');
      setRegisterOtpCode('');
      onSuccess(profile);
    } catch (err) {
      if (err instanceof BannedAccountError) {
        handleBannedException(err);
      } else {
        setError(formatSupabaseAuthError(err, 'register_otp'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendRegisterOtp = async () => {
    if (isBusy || registerCooldown > 0) return;
    const targetEmail = pendingRegisterEmail || normalizedEmail;
    clearFeedback();
    setResendingOtp(true);
    try {
      const sentEmail = await resendSignUpOtp(targetEmail);
      setRegisterCooldown(60);
      setSuccessNotice(`新的 6 位数字验证码已重新发送至 ${sentEmail}（有效期 10 分钟）`);
    } catch (err) {
      if (err instanceof BannedAccountError) {
        handleBannedException(err);
      } else {
        setError(formatSupabaseAuthError(err, 'register_otp'));
      }
    } finally {
      setResendingOtp(false);
    }
  };

  const handleForgotRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    setTouchedEmail(true);
    clearFeedback();

    if (!normalizedEmail || !isValidEmailFormat(normalizedEmail)) {
      setError('请输入正确的注册邮箱地址');
      return;
    }

    setSubmitting(true);
    try {
      const sentEmail = await sendPasswordResetEmail(normalizedEmail);
      setPendingForgotEmail(sentEmail);
      setForgotOtpCode('');
      setRecoveryOtpVerifiedForEmail(null);
      setPassword('');
      setConfirmPassword('');
      setTouchedPassword(false);
      setTouchedConfirmPassword(false);
      setForgotStep('verify');
      setForgotCooldown(60);
      setSuccessNotice(
        `6 位重置验证码已发送至 ${sentEmail}（有效期 10 分钟），请查收并设置新密码`
      );
    } catch (err) {
      if (err instanceof BannedAccountError) {
        handleBannedException(err);
      } else {
        setError(formatSupabaseAuthError(err, 'forgot'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendForgotOtp = async () => {
    if (isBusy || forgotCooldown > 0) return;
    const targetEmail = pendingForgotEmail || normalizedEmail;
    clearFeedback();
    setResendingOtp(true);
    try {
      const sentEmail = await sendPasswordResetEmail(targetEmail);
      setRecoveryOtpVerifiedForEmail(null);
      setForgotOtpCode('');
      setForgotCooldown(60);
      setSuccessNotice(`新的 6 位重置验证码已发送至 ${sentEmail}（有效期 10 分钟）`);
    } catch (err) {
      if (err instanceof BannedAccountError) {
        handleBannedException(err);
      } else {
        setError(formatSupabaseAuthError(err, 'forgot'));
      }
    } finally {
      setResendingOtp(false);
    }
  };

  const handleForgotVerifyAndReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    const targetEmail = pendingForgotEmail || normalizedEmail;
    const isAlreadyVerified = recoveryOtpVerifiedForEmail === targetEmail;

    setTouchedPassword(true);
    setTouchedConfirmPassword(true);
    clearFeedback();

    if (!isAlreadyVerified && !isValidOtpCode(forgotOtpCode)) {
      setError('请输入完整的 6 位数字验证码');
      return;
    }

    const strongErr = getStrongPasswordError(password);
    if (strongErr) {
      setError(strongErr);
      return;
    }
    if (password !== confirmPassword) {
      setError('两次输入的新密码不一致，请重新核对');
      return;
    }

    setSubmitting(true);
    try {
      await verifyRecoveryOtpAndResetPassword({
        email: targetEmail,
        token: forgotOtpCode,
        newPassword: password,
        alreadyVerified: isAlreadyVerified,
        onOtpVerified: () => setRecoveryOtpVerifiedForEmail(targetEmail),
      });

      setEmail(targetEmail);
      setMode('login');
      setForgotStep('request');
      setForgotOtpCode('');
      setPendingForgotEmail('');
      setRecoveryOtpVerifiedForEmail(null);
      setPassword('');
      setConfirmPassword('');
      setShowPassword(false);
      setShowConfirmPassword(false);
      setTouchedPassword(false);
      setTouchedConfirmPassword(false);
      setSuccessNotice('密码已重置，请使用新密码登录');
    } catch (err) {
      if (err instanceof BannedAccountError) {
        handleBannedException(err);
      } else {
        setError(formatSupabaseAuthError(err, 'recovery_otp'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    setTouchedPassword(true);
    setTouchedConfirmPassword(true);
    clearFeedback();

    const strongErr = getStrongPasswordError(password);
    if (strongErr) {
      setError(strongErr);
      return;
    }
    if (password !== confirmPassword) {
      setError('两次输入的新密码不一致，请重新核对');
      return;
    }

    setSubmitting(true);
    try {
      await updateAccountPassword(password);
      setSuccessNotice('新密码设置成功，正在为您进入欲衡阁...');
      setPassword('');
      setConfirmPassword('');
      if (onRecoveryComplete) {
        onRecoveryComplete();
      } else {
        onSuccess();
      }
    } catch (err) {
      setError(formatSupabaseAuthError(err, 'recovery'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleOAuthSignIn = async (provider: OAuthProviderId) => {
    if (isBusy) return;
    setOauthLoadingProvider(provider);
    clearFeedback();

    try {
      safeLocalStorage.removeItem('local_mock_user');
      const profile = await signInWithProviderAndVerify(provider);
      if (profile) {
        onSuccess(profile);
      }
    } catch (err) {
      if (err instanceof BannedAccountError) {
        handleBannedException(err);
      } else {
        console.error(`${provider} sign in failed:`, err);
        setError(formatSupabaseAuthError(err, 'oauth'));
      }
    } finally {
      setOauthLoadingProvider(null);
    }
  };

  const headerSubtitle =
    mode === 'register'
      ? registerStep === 'otp'
        ? '请输入邮箱收到的 6 位数字验证码以激活账号'
        : '创建欲衡阁读者账号，开启私密阅读与互动之旅'
      : mode === 'forgot'
        ? forgotStep === 'verify'
          ? '输入 6 位重置验证码并设置符合规则的新密码'
          : '输入您的注册或绑定邮箱，获取 6 位重置验证码'
        : mode === 'recovery'
          ? '请为您的账号设置新的安全登录密码'
          : '登录欲衡阁专栏，继续您的阅读与创作';

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#f7f3eb] dark:bg-stone-950 px-3 py-8 sm:px-6 lg:px-8 transition-colors">
      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-md space-y-5 bg-[#fdfaf6]/95 dark:bg-stone-900/95 backdrop-blur-md p-5 sm:p-8 rounded-3xl shadow-md border border-[#e6dccd] dark:border-stone-800"
      >
        {/* Header Emblem */}
        <div className="flex flex-col items-center text-center">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f3ece0] dark:bg-stone-800 border border-[#e4d7c5] dark:border-stone-700 text-[#7c2d12] dark:text-amber-300 mb-3.5 shadow-2xs">
            {mode === 'forgot' || mode === 'recovery' ? (
              <KeyRound className="h-6 w-6" />
            ) : (
              <BookOpen className="h-6 w-6" />
            )}
          </div>
          <h2 className="font-serif text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-100">
            {mode === 'register'
              ? '加入欲衡阁空间'
              : mode === 'forgot'
                ? '找回 / 设置密码'
                : mode === 'recovery'
                  ? '重置您的登录密码'
                  : '欢迎回到欲衡阁'}
          </h2>
          <p className="mt-1.5 text-xs sm:text-sm text-stone-500 dark:text-stone-400 font-medium max-w-xs leading-relaxed">
            {headerSubtitle}
          </p>
        </div>

        {/* Mode Switcher Tabs for Login / Register */}
        {(mode === 'login' || mode === 'register') && (
          <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-[#efe7da]/85 dark:bg-stone-800/90 p-1 relative border border-[#e4d8c7]/70 dark:border-stone-700/70">
            <button
              type="button"
              onClick={() => switchMode('login')}
              disabled={isBusy}
              className={`relative z-10 min-h-[40px] py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'text-stone-900 dark:text-stone-100'
                  : 'text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
              }`}
              id="auth-tab-login"
            >
              {mode === 'login' && (
                <motion.span
                  layoutId="auth-mode-tab-pill"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-xl bg-white dark:bg-stone-900 shadow-xs -z-10 border border-[#e6dccf]/70 dark:border-stone-700"
                />
              )}
              邮箱密码登录
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              disabled={isBusy}
              className={`relative z-10 min-h-[40px] py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'text-stone-900 dark:text-stone-100'
                  : 'text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
              }`}
              id="auth-tab-register"
            >
              {mode === 'register' && (
                <motion.span
                  layoutId="auth-mode-tab-pill"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-xl bg-white dark:bg-stone-900 shadow-xs -z-10 border border-[#e6dccf]/70 dark:border-stone-700"
                />
              )}
              邮箱注册账号
            </button>
          </div>
        )}

        {/* Prominent Banned Alert Banner & Feedback Notices */}
        <AnimatePresence initial={false}>
          {activeBanNotice && (
            <motion.div
              key="login-banned-banner"
              initial={{ opacity: 0, y: -6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.98 }}
              transition={{ duration: 0.16 }}
              className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-900 space-y-2 text-left"
              id="login-banned-banner"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-rose-800">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600" />
                  <span>账号封禁拦截通知</span>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-bold text-[10px]">
                  {activeBanNotice.bannedUntil
                    ? formatBanDurationRemaining(activeBanNotice.bannedUntil)
                    : '永久封禁'}
                </span>
              </div>
              <div className="bg-white/75 border border-rose-100 rounded-xl px-3 py-2 space-y-1 text-[11px] text-rose-800">
                <p>
                  <span className="font-bold">封禁理由：</span>
                  {activeBanNotice.reason || '违反社区管理规范'}
                </p>
                <p>
                  <span className="font-bold">解封时间：</span>
                  {activeBanNotice.bannedUntil
                    ? `${formatBannedUntilDateTime(activeBanNotice.bannedUntil)}（到期自动解封）`
                    : '永久封禁'}
                </p>
              </div>
            </motion.div>
          )}

          {error && !activeBanNotice && (
            <motion.div
              key="login-error-banner"
              initial={{ opacity: 0, y: -6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.98 }}
              transition={{ duration: 0.16 }}
              className="rounded-xl bg-rose-50 border border-rose-100 p-3.5 text-xs text-rose-800 font-medium whitespace-pre-line leading-relaxed flex items-start gap-2"
              id="login-error-container"
            >
              <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </motion.div>
          )}

          {successNotice && (
            <motion.div
              key="login-success-banner"
              initial={{ opacity: 0, y: -6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.98 }}
              transition={{ duration: 0.16 }}
              className="rounded-xl bg-emerald-50 border border-emerald-200/80 p-3.5 text-xs text-emerald-900 font-medium whitespace-pre-line leading-relaxed flex items-start gap-2"
              id="login-success-container"
            >
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{successNotice}</span>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={`${mode}-${registerStep}-${forgotStep}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          >

        {/* Email & Password Login Form */}
        {mode === 'login' && (
          <form onSubmit={handleEmailLogin} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <label
                htmlFor="login-email-input"
                className="text-xs font-bold text-gray-700 block"
              >
                电子邮箱
              </label>
              <div className="relative">
                <Mail className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-email-input"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error || activeBanNotice) clearFeedback();
                  }}
                  onBlur={() => setTouchedEmail(true)}
                  disabled={isBusy}
                  placeholder="请输入您的电子邮箱"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/40 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all disabled:opacity-60"
                />
              </div>
              {emailFieldError && (
                <p className="text-[11px] font-medium text-rose-600">{emailFieldError}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="login-password-input"
                  className="text-xs font-bold text-gray-700 block"
                >
                  登录密码
                </label>
                <button
                  type="button"
                  onClick={() => switchMode('forgot')}
                  disabled={isBusy}
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 hover:underline cursor-pointer disabled:opacity-50"
                  id="forgot-password-link"
                >
                  忘记密码？
                </button>
              </div>
              <div className="relative">
                <Lock className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-password-input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error || activeBanNotice) clearFeedback();
                  }}
                  onBlur={() => setTouchedPassword(true)}
                  disabled={isBusy}
                  placeholder="请输入至少 6 位密码"
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-gray-200 bg-gray-50/40 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-gray-400 hover:text-gray-600 rounded-lg cursor-pointer"
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {passwordFieldError && (
                <p className="text-[11px] font-medium text-rose-600">{passwordFieldError}</p>
              )}
            </div>

            <button
              type="submit"
              disabled={isBusy}
              className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-2xl text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 active:scale-[0.99] transition-all disabled:opacity-55 shadow-sm shadow-indigo-600/15 cursor-pointer"
              id="email-login-submit-btn"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在验证身份...</span>
                </>
              ) : (
                <span>登录欲衡阁</span>
              )}
            </button>
          </form>
        )}

        {/* Email & Password Register (Two-Step: Form -> 6-Digit OTP) */}
        {mode === 'register' && registerStep === 'form' && (
          <form onSubmit={handleEmailRegisterStepOne} className="space-y-3.5" noValidate>
            <div className="space-y-1.5">
              <label
                htmlFor="register-username-input"
                className="text-xs font-bold text-gray-700 block"
              >
                阅读笔名 / 昵称 <span className="text-gray-400 font-normal">（选填）</span>
              </label>
              <div className="relative">
                <UserIcon className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="register-username-input"
                  type="text"
                  maxLength={24}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  disabled={isBusy}
                  placeholder="可先填写您喜欢的显示昵称"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/40 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all disabled:opacity-60"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="register-email-input"
                className="text-xs font-bold text-gray-700 block"
              >
                电子邮箱
              </label>
              <div className="relative">
                <Mail className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="register-email-input"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error || activeBanNotice || successNotice) clearFeedback();
                  }}
                  onBlur={() => setTouchedEmail(true)}
                  disabled={isBusy}
                  placeholder="请输入用于接收验证码与登录的邮箱"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/40 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all disabled:opacity-60"
                />
              </div>
              {emailFieldError && (
                <p className="text-[11px] font-medium text-rose-600">{emailFieldError}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="register-password-input"
                className="text-xs font-bold text-gray-700 block"
              >
                设置密码
              </label>
              <div className="relative">
                <Lock className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="register-password-input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error || activeBanNotice) clearFeedback();
                  }}
                  onBlur={() => setTouchedPassword(true)}
                  disabled={isBusy}
                  placeholder="至少 6 位，含大小写字母、数字与符号"
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-gray-200 bg-gray-50/40 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-gray-400 hover:text-gray-600 rounded-lg cursor-pointer"
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {passwordFieldError && (
                <p className="text-[11px] font-medium text-rose-600">{passwordFieldError}</p>
              )}
              <PasswordPolicyChecklist password={password} />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="register-confirm-password-input"
                className="text-xs font-bold text-gray-700 block"
              >
                确认密码
              </label>
              <div className="relative">
                <Lock className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="register-confirm-password-input"
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (error || activeBanNotice) clearFeedback();
                  }}
                  onBlur={() => setTouchedConfirmPassword(true)}
                  disabled={isBusy}
                  placeholder="请再次输入密码"
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-gray-200 bg-gray-50/40 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-gray-400 hover:text-gray-600 rounded-lg cursor-pointer"
                  aria-label={showConfirmPassword ? '隐藏确认密码' : '显示确认密码'}
                >
                  {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {confirmPasswordFieldError && (
                <p className="text-[11px] font-medium text-rose-600">{confirmPasswordFieldError}</p>
              )}
            </div>

            <button
              type="submit"
              disabled={isBusy}
              className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-2xl text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 active:scale-[0.99] transition-all disabled:opacity-55 shadow-sm shadow-indigo-600/15 cursor-pointer"
              id="email-register-submit-btn"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在发送注册验证码...</span>
                </>
              ) : (
                <span>下一步：发送 6 位邮箱验证码</span>
              )}
            </button>

            <AuthSecurityRulesNotice />
          </form>
        )}

        {/* Register Step 2: 6-Digit OTP Verification */}
        {mode === 'register' && registerStep === 'otp' && (
          <form onSubmit={handleVerifyRegisterOtp} className="space-y-4" noValidate>
            <div className="rounded-2xl bg-indigo-50/60 border border-indigo-100 p-3.5 text-xs text-indigo-950 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-indigo-600" />
                  <span>验证邮箱：{pendingRegisterEmail || normalizedEmail}</span>
                </span>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setRegisterStep('form');
                    setRegisterOtpCode('');
                    clearFeedback();
                  }}
                  className="text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer shrink-0 disabled:opacity-50"
                >
                  更换邮箱
                </button>
              </div>
              <p className="text-[11px] text-indigo-700/80 flex items-center gap-1">
                <Clock className="h-3 w-3 shrink-0" />
                <span>{OTP_POLICY_HINT}，支持直接粘贴 6 位数字</span>
              </p>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-gray-700 block">
                请输入 6 位邮箱验证码
              </label>
              <OtpCodeInput
                value={registerOtpCode}
                onChange={(val) => {
                  setRegisterOtpCode(val);
                  if (error) setError(null);
                }}
                disabled={isBusy}
                hasError={Boolean(error)}
                idPrefix="register-otp"
              />
            </div>

            <button
              type="submit"
              disabled={isBusy || registerOtpCode.length !== 6}
              className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-2xl text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 active:scale-[0.99] transition-all disabled:opacity-55 shadow-sm shadow-indigo-600/15 cursor-pointer"
              id="verify-register-otp-btn"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在核验验证码...</span>
                </>
              ) : (
                <span>确认并完成注册</span>
              )}
            </button>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  setRegisterStep('form');
                  setRegisterOtpCode('');
                  clearFeedback();
                }}
                disabled={isBusy}
                className="inline-flex items-center gap-1 text-xs font-bold text-gray-500 hover:text-gray-800 cursor-pointer disabled:opacity-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>返回修改信息</span>
              </button>

              <button
                type="button"
                onClick={handleResendRegisterOtp}
                disabled={isBusy || registerCooldown > 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-gray-50 border border-gray-200 text-indigo-600 hover:bg-indigo-50/60 transition-colors cursor-pointer disabled:opacity-50"
                id="resend-register-otp-btn"
              >
                {resendingOtp ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                <span>
                  {registerCooldown > 0 ? `重新发送 (${registerCooldown}s)` : '重新发送验证码'}
                </span>
              </button>
            </div>

            <AuthSecurityRulesNotice />
          </form>
        )}

        {/* Forgot Password Step 1: Request 6-Digit Reset OTP */}
        {mode === 'forgot' && forgotStep === 'request' && (
          <form onSubmit={handleForgotRequestOtp} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <label
                htmlFor="forgot-email-input"
                className="text-xs font-bold text-gray-700 block"
              >
                绑定邮箱地址
              </label>
              <div className="relative">
                <Mail className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="forgot-email-input"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error || successNotice || activeBanNotice) clearFeedback();
                  }}
                  onBlur={() => setTouchedEmail(true)}
                  disabled={isBusy}
                  placeholder="请输入您的注册或第三方绑定邮箱"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/40 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all disabled:opacity-60"
                />
              </div>
              {emailFieldError && (
                <p className="text-[11px] font-medium text-rose-600">{emailFieldError}</p>
              )}
              <p className="text-[11px] text-gray-400 leading-relaxed pt-0.5">
                {OTP_POLICY_HINT}。若您此前仅通过 Google / GitHub / Discord 登录，也可在此通过同邮箱验证码设置独立密码。
              </p>
            </div>

            <button
              type="submit"
              disabled={isBusy}
              className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-2xl text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 active:scale-[0.99] transition-all disabled:opacity-55 shadow-sm shadow-indigo-600/15 cursor-pointer"
              id="forgot-password-submit-btn"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在检查状态并发送验证码...</span>
                </>
              ) : (
                <span>发送 6 位重置验证码</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => switchMode('login')}
              disabled={isBusy}
              className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-bold text-gray-600 hover:text-indigo-600 hover:bg-gray-50 transition-colors cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>返回邮箱密码登录</span>
            </button>

            <AuthSecurityRulesNotice />
          </form>
        )}

        {/* Forgot Password Step 2: Enter 6-Digit OTP + Set Strong New Password */}
        {mode === 'forgot' && forgotStep === 'verify' && (
          <form onSubmit={handleForgotVerifyAndReset} className="space-y-4" noValidate>
            <div className="rounded-2xl bg-indigo-50/60 border border-indigo-100 p-3.5 text-xs text-indigo-950 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold flex items-center gap-1.5 truncate">
                  <Mail className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                  <span className="truncate">重置邮箱：{pendingForgotEmail || normalizedEmail}</span>
                </span>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    if (recoveryOtpVerifiedForEmail) {
                      void forceSignOutAndClearLocalSession();
                    }
                    setForgotStep('request');
                    setForgotOtpCode('');
                    setRecoveryOtpVerifiedForEmail(null);
                    clearFeedback();
                  }}
                  className="text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer shrink-0 disabled:opacity-50"
                >
                  更换邮箱
                </button>
              </div>
              <p className="text-[11px] text-indigo-700/80 flex items-center gap-1">
                <Clock className="h-3 w-3 shrink-0" />
                <span>{OTP_POLICY_HINT}，请查收邮件并填入验证码</span>
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-gray-700">6 位重置验证码</label>
                {recoveryOtpVerifiedForEmail === (pendingForgotEmail || normalizedEmail) ? (
                  <span className="text-[11px] font-bold text-emerald-600">✓ 验证码已核验</span>
                ) : (
                  <button
                    type="button"
                    onClick={handleResendForgotOtp}
                    disabled={isBusy || forgotCooldown > 0}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer disabled:opacity-50"
                    id="resend-forgot-otp-btn"
                  >
                    <RefreshCw className={`h-3 w-3 ${resendingOtp ? 'animate-spin' : ''}`} />
                    <span>
                      {forgotCooldown > 0 ? `重新发送 (${forgotCooldown}s)` : '重新发送验证码'}
                    </span>
                  </button>
                )}
              </div>
              <OtpCodeInput
                value={forgotOtpCode}
                onChange={(val) => {
                  setForgotOtpCode(val);
                  if (error) setError(null);
                }}
                disabled={isBusy || recoveryOtpVerifiedForEmail === (pendingForgotEmail || normalizedEmail)}
                hasError={Boolean(error)}
                idPrefix="forgot-otp"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="forgot-new-password-input"
                className="text-xs font-bold text-gray-700 block"
              >
                设置新密码
              </label>
              <div className="relative">
                <Lock className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="forgot-new-password-input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error || activeBanNotice) clearFeedback();
                  }}
                  onBlur={() => setTouchedPassword(true)}
                  disabled={isBusy}
                  placeholder="至少 6 位，含大小写字母、数字与符号"
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-gray-200 bg-gray-50/40 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-gray-400 hover:text-gray-600 rounded-lg cursor-pointer"
                  aria-label={showPassword ? '隐藏新密码' : '显示新密码'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {passwordFieldError && (
                <p className="text-[11px] font-medium text-rose-600">{passwordFieldError}</p>
              )}
              <PasswordPolicyChecklist password={password} />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="forgot-confirm-password-input"
                className="text-xs font-bold text-gray-700 block"
              >
                确认新密码
              </label>
              <div className="relative">
                <Lock className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="forgot-confirm-password-input"
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (error || activeBanNotice) clearFeedback();
                  }}
                  onBlur={() => setTouchedConfirmPassword(true)}
                  disabled={isBusy}
                  placeholder="请再次输入新密码"
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-gray-200 bg-gray-50/40 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-gray-400 hover:text-gray-600 rounded-lg cursor-pointer"
                  aria-label={showConfirmPassword ? '隐藏确认新密码' : '显示确认新密码'}
                >
                  {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {confirmPasswordFieldError && (
                <p className="text-[11px] font-medium text-rose-600">{confirmPasswordFieldError}</p>
              )}
            </div>

            <button
              type="submit"
              disabled={isBusy}
              className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-2xl text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 active:scale-[0.99] transition-all disabled:opacity-55 shadow-sm shadow-indigo-600/15 cursor-pointer"
              id="forgot-verify-reset-submit-btn"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在校验并重置密码...</span>
                </>
              ) : (
                <span>确认重置密码</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => switchMode('login')}
              disabled={isBusy}
              className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-bold text-gray-600 hover:text-indigo-600 hover:bg-gray-50 transition-colors cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>返回邮箱密码登录</span>
            </button>

            <AuthSecurityRulesNotice />
          </form>
        )}

        {/* Recovery Link Fallback: Set New Password Form */}
        {mode === 'recovery' && (
          <form onSubmit={handleResetPasswordSubmit} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <label
                htmlFor="recovery-password-input"
                className="text-xs font-bold text-gray-700 block"
              >
                新密码
              </label>
              <div className="relative">
                <Lock className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="recovery-password-input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  onBlur={() => setTouchedPassword(true)}
                  disabled={isBusy}
                  placeholder="至少 6 位，含大小写字母、数字与符号"
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-gray-200 bg-gray-50/40 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-gray-400 hover:text-gray-600 rounded-lg cursor-pointer"
                  aria-label={showPassword ? '隐藏新密码' : '显示新密码'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {passwordFieldError && (
                <p className="text-[11px] font-medium text-rose-600">{passwordFieldError}</p>
              )}
              <PasswordPolicyChecklist password={password} />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="recovery-confirm-password-input"
                className="text-xs font-bold text-gray-700 block"
              >
                确认新密码
              </label>
              <div className="relative">
                <Lock className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="recovery-confirm-password-input"
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  onBlur={() => setTouchedConfirmPassword(true)}
                  disabled={isBusy}
                  placeholder="请再次输入新密码"
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-gray-200 bg-gray-50/40 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-gray-400 hover:text-gray-600 rounded-lg cursor-pointer"
                  aria-label={showConfirmPassword ? '隐藏确认新密码' : '显示确认新密码'}
                >
                  {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {confirmPasswordFieldError && (
                <p className="text-[11px] font-medium text-rose-600">{confirmPasswordFieldError}</p>
              )}
            </div>

            <button
              type="submit"
              disabled={isBusy}
              className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-2xl text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 active:scale-[0.99] transition-all disabled:opacity-55 shadow-sm shadow-indigo-600/15 cursor-pointer"
              id="recovery-password-submit-btn"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在更新密码...</span>
                </>
              ) : (
                <span>保存新密码并进入系统</span>
              )}
            </button>

              <AuthSecurityRulesNotice />
            </form>
          )}
          </motion.div>
        </AnimatePresence>

        {/* Multi-Provider OAuth Co-existence (Google / GitHub / Discord) */}
        {(mode === 'login' || mode === 'register') && (
          <div className="space-y-3.5 pt-1">
            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-[#e8dfd2] dark:border-stone-800" />
              <span className="shrink mx-3 text-[11px] font-semibold text-stone-400 dark:text-stone-500">
                或使用第三方身份快捷授权
              </span>
              <div className="flex-grow border-t border-[#e8dfd2] dark:border-stone-800" />
            </div>

            <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
              {OAUTH_PROVIDERS_CONFIG.map((provider) => {
                const isProviderLoading = oauthLoadingProvider === provider.id;
                return (
                  <motion.button
                    key={provider.id}
                    type="button"
                    onClick={() => handleOAuthSignIn(provider.id)}
                    disabled={isBusy}
                    whileHover={isBusy ? undefined : { y: -1 }}
                    whileTap={isBusy ? undefined : { scale: 0.97 }}
                    transition={{ type: 'spring', stiffness: 450, damping: 28 }}
                    className={`min-h-[46px] flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 py-2.5 border rounded-2xl text-xs sm:text-sm font-bold transition-colors disabled:opacity-50 shadow-2xs cursor-pointer ${provider.buttonClass}`}
                    id={`oauth-sign-in-${provider.id}-btn`}
                    title={`使用 ${provider.label} 账号${mode === 'register' ? '注册' : '登录'}`}
                  >
                    {isProviderLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                    ) : (
                      <ProviderBrandIcon provider={provider.id} className="h-4 w-4 shrink-0" />
                    )}
                    <span className="truncate">{provider.shortLabel}</span>
                  </motion.button>
                );
              })}
            </div>

            {isIOSStandalonePWA && (
              <div className="flex items-start gap-2 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/40 p-3 text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed font-medium">
                <Info className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>
                  iOS 主屏幕 PWA 提示：系统会对主屏幕应用与 Safari 做存储隔离。若第三方授权后未自动进入，可使用上方邮箱密码登录或先在 Safari 浏览器打开本页面。
                </span>
              </div>
            )}

            <div className="flex items-center gap-2 text-center text-[11px] text-stone-500 dark:text-stone-400 justify-center bg-[#f6f0e6]/80 dark:bg-stone-800/60 p-3 rounded-xl border border-[#e8dfd2]/80 dark:border-stone-700/60 font-medium">
              <ShieldCheck className="h-4 w-4 text-[#7c2d12] dark:text-amber-300 shrink-0" />
              <span>支持多渠道身份互通关联 · 全端安全同步</span>
            </div>

            <DownloadCenterButton
              variant="login"
              onClick={() => setShowDownloadModal(true)}
            />
          </div>
        )}

        <div className="border-t border-[#e8dfd2] dark:border-stone-800 pt-4 text-center text-[11px] text-stone-500 dark:text-stone-400 space-y-2">
          <div className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 leading-relaxed">
            <span>登录或注册即代表您已阅读并同意</span>
            <button
              type="button"
              onClick={() => onNavigate('terms')}
              className="font-bold text-[#7c2d12] dark:text-amber-300 hover:underline cursor-pointer"
              id="auth-terms-link"
            >
              《欲衡阁服务条款》
            </button>
            <span>与</span>
            <button
              type="button"
              onClick={() => onNavigate('privacy')}
              className="font-bold text-[#7c2d12] dark:text-amber-300 hover:underline cursor-pointer"
              id="auth-privacy-link"
            >
              《欲衡阁隐私政策》
            </button>
          </div>
          <p className="text-[10px] text-stone-400 dark:text-stone-500">
            欲衡阁私密阅读与创作社区 · 全端安全身份认证
          </p>
        </div>
      </motion.div>

      {/* Banned Account Modal Dialog */}
      <AnimatePresence>
        {showBanModal && activeBanNotice && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/50 backdrop-blur-xs"
            onClick={() => setShowBanModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-white rounded-3xl border border-rose-100 p-6 shadow-2xl space-y-4 text-left"
              id="banned-account-modal"
            >
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-2xl bg-rose-50 text-rose-600 shrink-0">
                  <ShieldAlert className="h-6 w-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold font-display text-gray-900">
                    账号已被封禁
                  </h3>
                  <p className="text-[11px] text-rose-600 font-semibold">
                    系统已自动清除会话并阻断登录
                  </p>
                </div>
              </div>

              <div className="space-y-2.5 text-xs text-gray-600 leading-relaxed">
                <p className="font-medium text-gray-800">
                  系统已强制退出当前会话并阻断访问，请核对下方封禁详情：
                </p>
                {activeBanNotice.email && (
                  <p className="text-[11px] text-gray-500 font-mono bg-gray-50 border border-gray-100 rounded-xl px-3 py-1.5">
                    关联邮箱：{activeBanNotice.email}
                  </p>
                )}
                <div className="rounded-xl bg-rose-50/75 border border-rose-100 p-3 space-y-1.5 text-[11px] text-rose-800">
                  <div>
                    <span className="font-bold text-rose-900">封禁理由：</span>
                    <span>{activeBanNotice.reason || '违反社区管理规范'}</span>
                  </div>
                  <div>
                    <span className="font-bold text-rose-900">封禁期限：</span>
                    {activeBanNotice.bannedUntil ? (
                      <span>
                        {formatBannedUntilDateTime(activeBanNotice.bannedUntil)} 自动解封（
                        {formatBanDurationRemaining(activeBanNotice.bannedUntil)}）
                      </span>
                    ) : (
                      <span className="font-bold text-rose-700">永久封禁</span>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowBanModal(false)}
                className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                我知道了
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <DownloadCenterModal
        isOpen={showDownloadModal}
        onClose={() => setShowDownloadModal(false)}
      />
    </div>
  );
}
