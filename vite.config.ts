import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const pkgJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8'));
const resolvedAppVersion = (process.env.APP_VERSION || pkgJson.version || '1.0.0').replace(/^v/i, '');
const resolvedGithubRepo = process.env.VITE_GITHUB_REPO || process.env.GITHUB_REPOSITORY || 'Zhoyi011/YuHengGe';

export default defineConfig(({ mode }) => {
  const isProd = mode === 'production';

  return {
    base: '/',
    define: {
      'import.meta.env.VITE_APP_VERSION': JSON.stringify(resolvedAppVersion),
      'import.meta.env.VITE_GITHUB_REPO': JSON.stringify(resolvedGithubRepo),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        injectRegister: null,
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
        manifest: {
          id: '/',
          name: '欲衡阁 · 私密阅读平台',
          short_name: '欲衡阁',
          description: '精品、小众高质量专栏内容订阅、打卡与个人书架管理平台',
          lang: 'zh-CN',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'any',
          background_color: '#fafafa',
          theme_color: '#4f46e5',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,json}'],
          // Never precache version.json or source maps so update checks never read stale versions
          globIgnores: ['**/version.json', '**/*.map'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /\/version\.json$/],
          runtimeCaching: [
            {
              urlPattern: /\/version\.json(\?.*)?$/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/api\.github\.com\/repos\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/[a-z0-9-]+\.supabase\.co\/.*/i,
              handler: 'NetworkOnly',
            },
          ],
        },
        devOptions: {
          enabled: process.env.DISABLE_HMR !== 'true',
          type: 'module',
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      allowedHosts: true,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    build: {
      target: 'esnext',
      minify: 'esbuild',
      cssMinify: true,
      sourcemap: false,
      chunkSizeWarningLimit: 1000,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return;

            if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) {
              return 'vendor-react';
            }
            if (/[\\/]node_modules[\\/]@supabase[\\/]/.test(id)) {
              return 'vendor-supabase';
            }
            if (/[\\/]node_modules[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/.test(id)) {
              return 'vendor-motion';
            }
            if (/[\\/]node_modules[\\/]lucide-react[\\/]/.test(id)) {
              return 'vendor-lucide';
            }
            if (/[\\/]node_modules[\\/]opencc-js[\\/]/.test(id)) {
              return 'vendor-opencc';
            }
            if (/[\\/]node_modules[\\/]react-markdown[\\/]/.test(id)) {
              return 'vendor-markdown';
            }
          },
          chunkFileNames: 'assets/[name]-[hash].js',
          entryFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash].[ext]',
        },
      },
    },
    esbuild: {
      // Strip console logs and debugger in production builds for maximal performance and zero bloat
      drop: isProd ? ['console', 'debugger'] : [],
    },
  };
});
