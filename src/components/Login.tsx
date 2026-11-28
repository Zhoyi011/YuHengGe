import React, { useState, useEffect } from 'react';
import {
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithCredential,
  GoogleAuthProvider,
  User,
} from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { Loader2, BookOpen, ShieldCheck, ExternalLink, Info } from 'lucide-react';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { detectPlatformEnvironment } from '../utils/platform';
import DownloadCenterButton from './DownloadCenterButton';
import DownloadCenterModal from './DownloadCenterModal';
import { motion } from 'motion/react';

interface LoginProps {
  onNavigate: (route: string) => void;
  onSuccess: () => void;
}

const IOS_PWA_REDIRECT_MARKER = 'yuhengge_ios_pwa_redirect_at';

function createGoogleProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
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
    msg.includes('16:') ||
    msg.includes('12501')
  );
}

export default function Login({ onNavigate, onSuccess }: LoginProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showRedirectFallback, setShowRedirectFallback] = useState(false);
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

  const ensureUserProfile = React.useCallback(async (user: User) => {
    const userRef = doc(db, 'users', user.uid);
    const userDoc = await getDoc(userRef);

    if (!userDoc.exists()) {
      const emailVal = user.email || '';
      const isBootstrapOwner = [
        'zhoyilee@gmail.com',
        'junyit.luee11@gmail.com',
        'omnige.noreply@gmail.com',
      ].includes(emailVal.toLowerCase().trim());
      const initialRole = isBootstrapOwner ? 'owner' : 'reader';

      const payload = {
        firebaseUid: user.uid,
        email: emailVal.toLowerCase().trim(),
        username: user.displayName || `读者_${user.uid.slice(0, 6)}`,
        birthday: '',
        avatar:
          user.photoURL ||
          'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80',
        role: initialRole,
        createdAt: new Date().toISOString(),
        onboarded: false,
      };

      try {
        await setDoc(userRef, payload);
      } catch (fError) {
        handleFirestoreError(fError, OperationType.WRITE, `users/${user.uid}`);
      }
    }
  }, []);

  const formatAuthError = React.useCallback(
    (err: any): string => {
      const errorCode = String(err?.code || '');
      const errorMsg = String(err?.message || '');
      const errorStr = `${errorCode} ${errorMsg}`;

      if (errorStr.includes('auth/unauthorized-domain') || errorStr.includes('unauthorized-domain')) {
        const currentDomain = window.location.hostname || 'localhost';
        return `【网域授权未配置】\n当前访问域名（${currentDomain}）尚未加入 Firebase Authentication 授权网域。\n\n请前往 Firebase Console 控制台：\n1. 进入 Authentication ➔ Settings ➔ Authorized domains\n2. 确认已添加以下域名：\n👉 ${currentDomain}\n👉 yuhengge.vercel.app\n👉 localhost\n\n配置后刷新页面即可完成 Google 登录。`;
      }
      if (errorStr.includes('the client is offline') || errorStr.includes('offline')) {
        return '【数据库连接异常】\n已完成 Google 账号验证，但读取 Cloud Firestore 时处于离线或连接受阻状态，请检查网络或刷新重试。';
      }
      if (errorCode === 'auth/operation-not-allowed') {
        return 'Google 登录方式在 Firebase 控制台尚未启用，请前往 Sign-in method 中开启 Google 登录。';
      }
      if (errorCode === 'auth/popup-blocked') {
        return '登录弹窗被浏览器拦截，请允许弹窗或点击下方「改用页面跳转登录」。';
      }
      if (isUserCancellationError(err)) {
        return isNativePlatform
          ? '您已取消 Google 账号选择，未能完成登录。'
          : '您已关闭登录窗口，未能完成登录。';
      }
      if (errorStr.includes('10:') || errorStr.includes('DEVELOPER_ERROR')) {
        return 'Android 原生 Google 登录签名配置不匹配（DEVELOPER_ERROR / 10），请核对 Firebase 控制台中的包名（com.secret.reading）与当前 APK 的 SHA-1 / SHA-256 指纹是否一致，并重新同步 google-services.json。';
      }
      return errorMsg || '谷歌登录失败，请稍后重试。';
    },
    [isNativePlatform]
  );

  // Handle redirect-based Google sign-in completion (Web / iOS PWA fallback)
  useEffect(() => {
    if (isNativePlatform) return;

    let active = true;
    const checkRedirectSignIn = async () => {
      const pendingRedirectAt = safeSessionStorage.getItem(IOS_PWA_REDIRECT_MARKER);
      try {
        const redirectResult = await getRedirectResult(auth);
        if (!active) return;

        if (redirectResult?.user) {
          safeSessionStorage.removeItem(IOS_PWA_REDIRECT_MARKER);
          setLoading(true);
          await ensureUserProfile(redirectResult.user);
          if (active) {
            onSuccess();
          }
          return;
        }

        if (isIOSStandalonePWA && pendingRedirectAt) {
          safeSessionStorage.removeItem(IOS_PWA_REDIRECT_MARKER);
          setShowRedirectFallback(true);
          setError(
            '检测到 iOS 主屏幕 PWA 环境在跳转回调后未能保留登录会话（这是 iOS WebKit 的独立存储隔离限制）。建议您：\n1. 点击下方「在页面中跳转登录」重试；或\n2. 在 Safari 浏览器打开本站点完成登录，或关闭「跨站跟踪限制」后重试。'
          );
        }
      } catch (err: any) {
        if (!active) return;
        safeSessionStorage.removeItem(IOS_PWA_REDIRECT_MARKER);
        console.error('Redirect Google sign in check failed:', err);
        setShowRedirectFallback(true);
        setError(formatAuthError(err));
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void checkRedirectSignIn();
    return () => {
      active = false;
    };
  }, [isNativePlatform, isIOSStandalonePWA, ensureUserProfile, onSuccess, formatAuthError]);

  const handleNativeGoogleSignIn = async () => {
    let nativeResult;
    try {
      nativeResult = await FirebaseAuthentication.signInWithGoogle({
        skipNativeAuth: true,
        customParameters: [{ key: 'prompt', value: 'select_account' }],
      });
    } catch (primaryErr: any) {
      if (isUserCancellationError(primaryErr)) {
        throw primaryErr;
      }
      // Fallback to legacy Play Services GoogleSignIn intent on older Android devices
      // where Android Credential Manager is unavailable or throws provider errors.
      nativeResult = await FirebaseAuthentication.signInWithGoogle({
        skipNativeAuth: true,
        useCredentialManager: false,
        customParameters: [{ key: 'prompt', value: 'select_account' }],
      });
    }

    const idToken = nativeResult?.credential?.idToken;
    if (!idToken) {
      throw new Error('未能从 Android 原生 Google 服务获取身份令牌（idToken），请核对 google-services.json 配置。');
    }

    const credential = GoogleAuthProvider.credential(idToken);
    const result = await signInWithCredential(auth, credential);
    await ensureUserProfile(result.user);
    onSuccess();
  };

  const handleRedirectSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      safeLocalStorage.removeItem('local_mock_user');
      if (isIOSStandalonePWA) {
        safeSessionStorage.setItem(IOS_PWA_REDIRECT_MARKER, String(Date.now()));
      }
      await signInWithRedirect(auth, createGoogleProvider());
    } catch (err: any) {
      safeSessionStorage.removeItem(IOS_PWA_REDIRECT_MARKER);
      console.error('Google redirect sign in failed:', err);
      setError(formatAuthError(err));
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError(null);
    setShowRedirectFallback(false);

    try {
      safeLocalStorage.removeItem('local_mock_user');

      if (isNativePlatform) {
        await handleNativeGoogleSignIn();
        return;
      }

      const provider = createGoogleProvider();
      try {
        const result = await signInWithPopup(auth, provider);
        await ensureUserProfile(result.user);
        onSuccess();
      } catch (popupErr: any) {
        const code = String(popupErr?.code || '');
        const shouldAutoRedirect =
          code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment' ||
          (isIOSStandalonePWA && !isUserCancellationError(popupErr));

        if (shouldAutoRedirect) {
          if (isIOSStandalonePWA) {
            safeSessionStorage.setItem(IOS_PWA_REDIRECT_MARKER, String(Date.now()));
          }
          await signInWithRedirect(auth, createGoogleProvider());
          return;
        }
        throw popupErr;
      }
    } catch (err: any) {
      console.error('Google sign in failed:', err);
      const code = String(err?.code || '');
      if (
        !isNativePlatform &&
        (code === 'auth/popup-blocked' ||
          code === 'auth/popup-closed-by-user' ||
          isIOSStandalonePWA)
      ) {
        setShowRedirectFallback(true);
      }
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
            欢迎回到私密阅读空间~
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

          {!isNativePlatform && (showRedirectFallback || isIOSStandalonePWA) && (
            <button
              type="button"
              onClick={handleRedirectSignIn}
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-gray-50/80 hover:bg-gray-100 text-xs font-semibold text-gray-700 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <ExternalLink className="h-3.5 w-3.5 text-indigo-600" />
              <span>弹窗受阻或 iOS 主屏幕应用异常？改用页面跳转登录</span>
            </button>
          )}

          {isIOSStandalonePWA && (
            <div className="flex items-start gap-2 rounded-xl bg-amber-50/70 border border-amber-100 p-3 text-[11px] text-amber-800 leading-relaxed font-medium">
              <Info className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                iOS 主屏幕 PWA 提示：系统会对主屏幕应用与 Safari 做存储隔离。若登录后未自动进入，请尝试改用跳转登录或先在 Safari 浏览器打开本页面登录。
              </span>
            </div>
          )}

          <div className="flex items-center gap-2 text-center text-[11px] text-gray-500 justify-center bg-gray-50 p-3 rounded-xl border border-gray-100/60 font-semibold">
            <ShieldCheck className="h-4.5 w-4.5 text-indigo-600 shrink-0" />
            <span>
              {isNativePlatform
                ? '已启用 Android 原生 Google 凭证登录，无需跳转外置浏览器'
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
