import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { detectPlatformEnvironment } from './utils/platform';

const env = detectPlatformEnvironment();

// Register Service Worker strictly in Web/PWA environments.
// Never register SW inside Capacitor native APK or Electron desktop shells.
if (!env.isNativeApp && !env.isDesktopApp && 'serviceWorker' in navigator) {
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
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
