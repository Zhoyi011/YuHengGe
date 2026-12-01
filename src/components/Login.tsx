import React, { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Loader2, BookOpen, ShieldCheck, Info } from 'lucide-react';
import { safeLocalStorage } from '../utils/safeStorage';
import { detectPlatformEnvironment } from '../utils/platform';
import { claimOrCreateUserProfile, signInWithGoogleOAuth } from '../lib/supabase';
import DownloadCenterButton from './DownloadCenterButton';
import DownloadCenterModal from './DownloadCenterModal';
import { motion } from 'motion/react';

interface LoginProps {
  onNavigate: (route: string) => void;
  onSuccess: () => void;
}

function isUserCancellationError(err: any): boolean {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'user_cancelled' ||
    msg.includes('canceled') ||
    msg.includes('cancelled') ||
    msg.includes('取消')
  );
}

export default function Login({ onNavigate: _onNavigate, onSuccess }: LoginProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDownloadModal, setShowDownloadModal] = useState(false);

  const platformInfo = React.useMemo(() => detectPlatformEnvironment(), []);
  const isNativePlatform = React.useMemo(() => {
    try {
      return Capacitor.isNativePlatform();
    } catch {
      return platformInfo.isNativeApp;
    }
  }, [platformInfo.isNativeApp]);
  const isIOSStandalonePWA =
    !isNativePlatform && platformInfo.isPWAStandalone && platformInfo.visitorOS === 'ios';

  const formatAuthError = React.useCallback(
    (err: any): string => {
      const errorCode = String(err?.code || '');
      const errorMsg = String(err?.message || '');
      const errorStr = `${errorCode} ${errorMsg}`.toLowerCase();

      if (
        errorStr.includes('redirect_uri') ||
        errorStr.includes('redirect url') ||
        errorStr.includes('requested path is invalid')
      ) {
        const currentOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://yuhengge.vercel.app';
        return `【OAuth 回调地址未授权】\n请在 Supabase Dashboard ➔ Authentication ➔ URL Configuration 中把当前地址加入 Redirect URLs：\n👉 ${currentOrigin}/**\n\n并确认 Google Cloud Console OAuth 客户端的 Authorized redirect URIs 已配置：\n👉 https://orvyeueymeohrpubdmdu.supabase.co/auth/v1/callback`;
      }
      if (errorStr.includes('provider is not enabled') || errorStr.includes('unsupported provider')) {
        return 'Google 登录方式在 Supabase 控制台尚未启用，请前往 Authentication ➔ Providers 中开启 Google 并填入 Client ID 与 Client Secret。';
      }
      if (errorStr.includes('failed to fetch') || errorStr.includes('offline') || errorStr.includes('network')) {
        return '【云端连接异常】\n无法连接 Supabase 身份网关或数据库，请检查网络连接或稍后重试。';
      }
      if (isUserCancellationError(err)) {
        return isNativePlatform
          ? '您已取消 Google 账号选择，未能完成登录。'
          : '您已关闭登录窗口，未能完成登录。';
      }
      return errorMsg || '谷歌登录失败，请稍后重试。';
    },
    [isNativePlatform]
  );

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError(null);

    try {
      safeLocalStorage.removeItem('local_mock_user');
      const session = await signInWithGoogleOAuth();
      if (session) {
        await claimOrCreateUserProfile();
        onSuccess();
      }
    } catch (err: any) {
      console.error('Google sign in failed:', err);
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#fafafa] px-3 py-8 sm:px-6 lg:px-8">
      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-md space-y-6 bg-white p-6 sm:p-8 rounded-3xl shadow-xs border border-gray-100"
      >
        <div className="flex flex-col items-center text-center">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 mb-4 shadow-xs">
            <BookOpen className="h-6 w-6" />
          </div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-gray-900">
            欢迎回到欲衡阁空间~
          </h2>
          <p className="mt-2 text-sm text-gray-500 font-medium max-w-xs">
            请通过 Google 账户登录。
          </p>
        </div>

        {error && (
          <div
            className="rounded-xl bg-rose-50 border border-rose-100 p-4 text-xs text-rose-800 font-medium whitespace-pre-line leading-relaxed"
            id="login-error-container"
          >
            {error}
          </div>
        )}

        <div className="space-y-4 pt-2">
          {/* Main Google sign-in button */}
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={loading}
            className="w-full flex items-center justify-center gap-3 px-5 py-3.5 border border-indigo-100 hover:border-indigo-300 rounded-2xl text-sm font-bold text-indigo-950 bg-white hover:bg-indigo-50/40 active:scale-[0.99] transition-all disabled:opacity-50 shadow-xs cursor-pointer"
            id="google-sign-in-btn"
          >
            {loading ? (
              <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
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
                <span>
                  {isNativePlatform ? '使用 Google 账号原生登录' : '使用 Google 账号'}
                </span>
              </>
            )}
          </button>

          {isIOSStandalonePWA && (
            <div className="flex items-start gap-2 rounded-xl bg-amber-50/70 border border-amber-100 p-3 text-[11px] text-amber-800 leading-relaxed font-medium">
              <Info className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                iOS 主屏幕 PWA 提示：系统会对主屏幕应用与 Safari 做存储隔离。若登录后未自动进入，请先在 Safari 浏览器打开本页面完成登录。
              </span>
            </div>
          )}

          <div className="flex items-center gap-2 text-center text-[11px] text-gray-500 justify-center bg-gray-50 p-3 rounded-xl border border-gray-100/60 font-semibold">
            <ShieldCheck className="h-4.5 w-4.5 text-indigo-600 shrink-0" />
            <span>
              {isNativePlatform
                ? '将通过系统安全浏览器标签页完成 Google 授权并自动回跳应用'
                : '采用 Google SSO 原生单点登录，不保存任何第三方明文密码'}
            </span>
          </div>

          <DownloadCenterButton
            variant="login"
            onClick={() => setShowDownloadModal(true)}
          />
        </div>

        <div className="border-t border-gray-100 pt-5 text-center text-[11px] text-gray-400">
          <span>欲衡阁私密阅读专栏 · 专属安全身份校验系统</span>
        </div>
      </motion.div>

      <DownloadCenterModal
        isOpen={showDownloadModal}
        onClose={() => setShowDownloadModal(false)}
      />
    </div>
  );
}
