import React from 'react';
import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithCredential,
  User,
} from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { BookOpen, ShieldCheck, ArrowLeft } from 'lucide-react';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { detectPlatformEnvironment } from '../utils/platform';
import { motion } from 'motion/react';

interface RegisterProps {
  onNavigate: (route: string) => void;
  onSuccess: () => void;
}

const IOS_PWA_REGISTER_REDIRECT_MARKER = 'yuhengge_ios_pwa_register_redirect_at';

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

  const formatRegisterError = React.useCallback(
    (err: any): string => {
      const errorCode = String(err?.code || '');
      const errorMsg = String(err?.message || '');
      const errorStr = `${errorCode} ${errorMsg}`;

      if (errorStr.includes('auth/unauthorized-domain') || errorStr.includes('unauthorized-domain')) {
        const currentDomain = window.location.hostname || 'localhost';
        return `【网域授权未配置】\n当前访问域名（${currentDomain}）尚未加入 Firebase Authentication 授权网域。\n\n请前往 Firebase Console 控制台：\n1. 进入 Authentication ➔ Settings ➔ Authorized domains\n2. 确认已添加以下域名：\n👉 ${currentDomain}\n👉 yuhengge.vercel.app\n👉 localhost\n\n添加完成后刷新此页面即可完成 Google 注册。`;
      }
      if (errorStr.includes('the client is offline') || errorStr.includes('offline')) {
        return '【数据库连接异常】\n已连接 Google 账号认证，但读取 Cloud Firestore 时处于离线或连接受阻状态，请检查网络或刷新重试。';
      }
      if (errorCode === 'auth/operation-not-allowed') {
        return 'Google 登录方式在 Firebase 控制台尚未启用，请前往 Sign-in method 中开启 Google 登录。';
      }
      if (errorCode === 'auth/popup-blocked') {
        return '注册窗口被浏览器拦截，请允许弹窗或重新点击授权。';
      }
      if (isUserCancellationError(err)) {
        return isNativePlatform
          ? '您已取消 Google 账号选择，未能完成注册。'
          : '您已关闭授权窗口，未能完成注册。';
      }
      if (errorStr.includes('10:') || errorStr.includes('DEVELOPER_ERROR')) {
        return 'Android 原生 Google 登录签名配置不匹配（DEVELOPER_ERROR / 10），请核对 Firebase 包名（com.secret.reading）与 SHA-1 / SHA-256 指纹配置。';
      }
      return errorMsg || '注册失败，请返回并重试。';
    },
    [isNativePlatform]
  );

  React.useEffect(() => {
    if (isNativePlatform) return;
    let active = true;

    (async () => {
      try {
        const redirectResult = await getRedirectResult(auth);
        if (!active) return;

        if (redirectResult?.user) {
          safeSessionStorage.removeItem(IOS_PWA_REGISTER_REDIRECT_MARKER);
          setLoading(true);
          await ensureUserProfile(redirectResult.user);
          if (active) onSuccess();
          return;
        }

        const marker = safeSessionStorage.getItem(IOS_PWA_REGISTER_REDIRECT_MARKER);
        if (marker && isIOSStandalonePWA && !auth.currentUser) {
          safeSessionStorage.removeItem(IOS_PWA_REGISTER_REDIRECT_MARKER);
          setError(
            '检测到从 iOS 独立桌面应用发起跳转后状态未回传。请在 Safari 浏览器打开 yuhengge.vercel.app 完成登录/注册，或在主屏应用内直接允许弹窗登录。'
          );
        }
      } catch (err: any) {
        if (!active) return;
        safeSessionStorage.removeItem(IOS_PWA_REGISTER_REDIRECT_MARKER);
        setError(formatRegisterError(err));
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [ensureUserProfile, formatRegisterError, isIOSStandalonePWA, isNativePlatform, onSuccess]);

  const handleGoogleSignUp = async () => {
    setLoading(true);
    setError(null);
    try {
      safeLocalStorage.removeItem('local_mock_user');

      if (isNativePlatform) {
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
          nativeResult = await FirebaseAuthentication.signInWithGoogle({
            skipNativeAuth: true,
            useCredentialManager: false,
            customParameters: [{ key: 'prompt', value: 'select_account' }],
          });
        }
        const idToken = nativeResult?.credential?.idToken;
        if (!idToken) {
          throw new Error('未能从 Android 原生 Google 登录中获取到有效凭证 (idToken)，请确认已配置 google-services.json 与 SHA-1/SHA-256 指纹。');
        }
        const credential = GoogleAuthProvider.credential(idToken);
        const userCredential = await signInWithCredential(auth, credential);
        await ensureUserProfile(userCredential.user);
        onSuccess();
        return;
      }

      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      try {
        const result = await signInWithPopup(auth, provider);
        await ensureUserProfile(result.user);
        onSuccess();
      } catch (popupErr: any) {
        const code = String(popupErr?.code || '');
        if (
          isIOSStandalonePWA &&
          (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment')
        ) {
          safeSessionStorage.setItem(IOS_PWA_REGISTER_REDIRECT_MARKER, String(Date.now()));
          await signInWithRedirect(auth, provider);
          return;
        }
        throw popupErr;
      }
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
