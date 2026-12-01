import { Component, ErrorInfo, ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { detectPlatformEnvironment } from './utils/platform';

const env = detectPlatformEnvironment();
const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
const isPreviewOrDevHost =
  import.meta.env.DEV ||
  /^ais-dev-.*\.run\.app$/i.test(hostname) ||
  hostname === 'localhost' ||
  hostname === '127.0.0.1';

async function clearStaleServiceWorkersAndCaches(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((reg) => reg.unregister()));
    }
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((key) => window.caches.delete(key)));
    }
  } catch {
    // Ignore cleanup errors
  }
}

// Register Service Worker strictly in production Web/PWA environments.
// Never register SW inside Capacitor native APK, Electron desktop shells, Vite dev, or ais-dev preview.
if (!env.isNativeApp && !env.isDesktopApp && !isPreviewOrDevHost && 'serviceWorker' in navigator) {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      window.dispatchEvent(new CustomEvent('yuhengge:sw-update'));
    },
    onOfflineReady() {
      window.dispatchEvent(new CustomEvent('yuhengge:sw-offline-ready'));
    },
  });

  (window as unknown as { __yuhenggeUpdateSW?: (reloadPage?: boolean) => Promise<void> }).__yuhenggeUpdateSW = updateSW;
} else if (!env.isNativeApp && !env.isDesktopApp) {
  void clearStaleServiceWorkersAndCaches();
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || '页面渲染出现意外异常。',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[AppErrorBoundary]', error, info);
  }

  private handleResetAndReload = async () => {
    await clearStaleServiceWorkersAndCaches();
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh flex items-center justify-center bg-[#fafafa] px-4 py-8">
          <div className="max-w-md w-full bg-white rounded-3xl border border-gray-100 shadow-sm p-6 sm:p-8 text-center space-y-4">
            <h2 className="text-lg font-bold text-gray-900">欲衡阁页面加载异常</h2>
            <p className="text-xs text-gray-500 leading-relaxed break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={this.handleResetAndReload}
              className="w-full py-3 px-4 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              清理缓存并重新加载
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
