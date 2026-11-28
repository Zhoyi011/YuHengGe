import React, { useEffect, useState } from 'react';
import { Download, Smartphone, Monitor } from 'lucide-react';
import { detectPlatformEnvironment } from '../utils/platform';

interface DownloadCenterButtonProps {
  variant?: 'nav' | 'drawer' | 'login' | 'settings';
  onClick: () => void;
  className?: string;
}

export default function DownloadCenterButton({
  variant = 'nav',
  onClick,
  className = '',
}: DownloadCenterButtonProps) {
  const [env, setEnv] = useState(() => detectPlatformEnvironment());

  useEffect(() => {
    const syncEnv = () => setEnv(detectPlatformEnvironment());
    const mql = window.matchMedia?.('(display-mode: standalone)');
    mql?.addEventListener?.('change', syncEnv);
    window.addEventListener('appinstalled', syncEnv);
    return () => {
      mql?.removeEventListener?.('change', syncEnv);
      window.removeEventListener('appinstalled', syncEnv);
    };
  }, []);

  // Installed clients (Capacitor APK, Electron EXE/Linux, or installed PWA) must NEVER see the download entry
  if (env.isInstalledClient) {
    return null;
  }

  const isMobileOS = env.visitorOS === 'android' || env.visitorOS === 'ios';
  const Icon = isMobileOS ? Smartphone : env.visitorOS === 'windows' || env.visitorOS === 'linux' ? Monitor : Download;

  if (variant === 'nav') {
    return (
      <button
        type="button"
        onClick={onClick}
        title={`下载欲衡阁客户端（推荐：${env.recommendedTitle}）`}
        className={`hidden md:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-indigo-600 bg-indigo-50/75 hover:bg-indigo-100/80 border border-indigo-100/80 transition-all cursor-pointer ${className}`}
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>下载客户端</span>
      </button>
    );
  }

  if (variant === 'drawer') {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl text-xs font-bold text-indigo-700 bg-indigo-50/80 hover:bg-indigo-100/80 border border-indigo-100 transition-all cursor-pointer ${className}`}
      >
        <span className="flex items-center gap-3">
          <Icon className="h-4.5 w-4.5 text-indigo-600 shrink-0" />
          <span>下载多端客户端</span>
        </span>
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-lg bg-white text-indigo-600 border border-indigo-100">
          推荐
        </span>
      </button>
    );
  }

  if (variant === 'settings') {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-100 transition-all cursor-pointer ${className}`}
      >
        <Download className="h-3.5 w-3.5" />
        <span>下载客户端</span>
      </button>
    );
  }

  // Unified login screen entry matching Login.tsx card & button design language
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border border-indigo-100 bg-indigo-50/45 hover:bg-indigo-50/85 hover:border-indigo-200 transition-all text-left cursor-pointer group ${className}`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="h-9 w-9 rounded-xl bg-white border border-indigo-100 text-indigo-600 flex items-center justify-center shrink-0 shadow-2xs group-hover:scale-105 transition-transform">
          <Icon className="h-4.5 w-4.5" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-gray-900">下载欲衡阁客户端</span>
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-indigo-600 text-white shrink-0">
              推荐
            </span>
          </div>
          <p className="text-[11px] text-gray-500 truncate mt-0.5">
            适配当前设备：{env.recommendedTitle} · 支持多端同步
          </p>
        </div>
      </div>
      <Download className="h-4 w-4 text-indigo-600 shrink-0 group-hover:translate-y-0.5 transition-transform" />
    </button>
  );
}
