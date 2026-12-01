import React from 'react';
import { Capacitor } from '@capacitor/core';
import {
  supabase,
  signInWithGoogleOAuth,
  claimOrCreateUserProfile,
} from '../lib/supabase';
import { BookOpen, ShieldCheck, ArrowLeft } from 'lucide-react';
import { safeLocalStorage } from '../utils/safeStorage';
import { detectPlatformEnvironment } from '../utils/platform';
import { motion } from 'motion/react';

interface RegisterProps {
  onNavigate: (route: string) => void;
  onSuccess: () => void;
}

function isUserCancellationError(err: any): boolean {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    code === 'auth/user-cancelled' ||
    msg.includes('canceled') ||
    msg.includes('cancelled') ||
    msg.includes('user_canceled') ||
    msg.includes('closed')
  );
}

export default function Register({ onNavigate, onSuccess }: RegisterProps) {
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const platformInfo = React.useMemo(() => detectPlatformEnvironment(), []);
  const isNativePlatform = React.useMemo(() => {
    try {
      return Capacitor.isNativePlatform();
    } catch {
      return platformInfo.isNativeApp;
    }
  }, [platformInfo.isNativeApp]);

  const formatRegisterError = React.useCallback(
    (err: any): string => {
      const errorMsg = String(err?.message || '');
      const lower = errorMsg.toLowerCase();

      if (lower.includes('redirect_uri_mismatch') || lower.includes('invalid redirect')) {
        const currentDomain = window.location.origin;
        return `【OAuth 回调地址未授权】\n当前访问地址（${currentDomain}）尚未加入 Supabase Authentication Redirect URLs 白名单。\n\n请前往 Supabase Dashboard ➔ Authentication ➔ URL Configuration：\n添加 ${currentDomain}/** 与 https://yuhengge.vercel.app/** 后重试。`;
      }
      if (lower.includes('popup') && lower.includes('blocked')) {
        return '注册窗口被浏览器拦截，请允许弹窗或重新点击授权。';
      }
      if (isUserCancellationError(err)) {
        return isNativePlatform
          ? '您已取消 Google 账号选择，未能完成注册。'
          : '您已关闭授权窗口，未能完成注册。';
      }
      return errorMsg || '注册失败，请返回并重试。';
    },
    [isNativePlatform]
  );

  React.useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.user) {
        try {
          await claimOrCreateUserProfile();
          onSuccess();
        } catch (err: any) {
          console.warn('Register post-auth profile claim error:', err);
        }
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [onSuccess]);

  const handleGoogleSignUp = async () => {
    setLoading(true);
    setError(null);
    try {
      safeLocalStorage.removeItem('local_mock_user');
      const result = await signInWithGoogleOAuth();
      if (result?.user) {
        await claimOrCreateUserProfile();
        onSuccess();
        return;
      }
      // Redirect or native browser flow will complete via callback/appUrlOpen listener
    } catch (err: any) {
      console.error('Google sign up failed:', err);
      setError(formatRegisterError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-gray-50 px-4 py-8 sm:py-12 sm:px-6 lg:px-8">
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-md space-y-6 bg-white p-6 sm:p-8 rounded-3xl shadow-sm border border-gray-100"
      >
        <div className="flex flex-col items-center text-center">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 mb-4 shadow-xs">
            <BookOpen className="h-6 w-6" />
          </div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-gray-900">
            邮箱账户注册已停用
          </h2>
          <p className="mt-2 text-sm text-gray-500 font-medium max-w-xs">
            由于常规邮箱注册不受当前项目支持，现已永久关闭。请使用 Google SSO 一键登录，系统将自动录入并为您注册读者身份。
          </p>
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 border border-rose-100 p-4 text-xs text-rose-800 font-medium whitespace-pre-line" id="register-error-container">
            {error}
          </div>
        )}

        <div className="space-y-4 pt-2">
          {/* Main Google sign-in button */}
          <button
            type="button"
            onClick={handleGoogleSignUp}
            disabled={loading}
            className="w-full flex items-center justify-center gap-3 px-5 py-3.5 border border-indigo-100 hover:border-indigo-300 rounded-2xl text-sm font-bold text-indigo-950 bg-white hover:bg-indigo-50/40 active:scale-[0.99] transition-all disabled:opacity-50 shadow-sm cursor-pointer"
            id="google-signup-btn"
          >
            {loading ? (
              <span className="flex items-center gap-1">正在连接 Google 安全网关...</span>
            ) : (
              <>
                <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.77-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.68-5.17 3.68-8.82z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.97-1.08 7.96-2.91l-3.86-3c-1.08.72-2.45 1.16-4.1 1.16-3.15 0-5.81-2.13-6.76-5.01H1.32v3.1c2 3.97 6.11 6.66 10.68 6.66z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.24 14.24a7.19 7.19 0 0 1 0-4.48V6.66H1.32a11.956 11.956 0 0 0 0 10.68l3.92-3.1z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.43 0 3.32 2.69 1.32 6.66l3.92 3.1c.95-2.88 3.61-5.01 6.76-5.01z"
                  />
                </svg>
                <span>直接通过 Google SSO 自动创建并登录</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-2 text-center text-[11px] text-gray-500 justify-center bg-gray-50 p-3 rounded-xl border border-gray-100/60 font-semibold">
            <ShieldCheck className="h-4.5 w-4.5 text-indigo-600 shrink-0" />
            <span>采用 Google 原生单点登录，不保存任何第三方明文密码</span>
          </div>
        </div>

        <div className="pt-2 border-t border-gray-100 flex justify-between items-center text-xs">
          <button
            type="button"
            onClick={() => onNavigate('login')}
            className="font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer transition-colors"
            id="register-back-to-login-btn"
          >
            <ArrowLeft className="h-4 w-4" /> 返回登录页
          </button>

          <span className="text-[11px] text-gray-400">欲衡阁专栏安全系统</span>
        </div>
      </motion.div>
    </div>
  );
}
