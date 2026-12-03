/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  readonly VITE_GOOGLE_DRIVE_CLIENT_ID?: string;
  readonly VITE_APP_VERSION?: string;
  readonly VITE_GITHUB_REPO?: string;
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_VERSION_MANIFEST_URL?: string;
  readonly VITE_CLOUDINARY_CLOUD_NAME?: string;
  readonly VITE_CLOUDINARY_UPLOAD_PRESET?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface YuHengGeDesktopBridge {
  isDesktop: boolean;
  platform: string;
  arch: string;
  openExternal: (url: string) => Promise<boolean>;
  getInfo: () => Promise<{
    isDesktop: boolean;
    platform: string;
    arch: string;
    appVersion: string;
  }>;
}

interface Window {
  yuhenggeDesktop?: YuHengGeDesktopBridge;
}
