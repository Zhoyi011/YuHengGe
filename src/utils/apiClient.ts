import { detectPlatformEnvironment } from './platform';

export const DEFAULT_PUBLIC_WEB_ORIGIN = 'https://yuhengge.vercel.app';

export function getApiBaseUrl(): string {
  const raw = import.meta.env.VITE_API_BASE_URL || '';
  const configured = raw.trim().replace(/\/+$/, '');

  // If running on web (http/https) without explicit VITE_API_BASE_URL, use relative /api/*;
  // On native APK or Electron desktop, fall back to production web backend origin.
  if (!configured) {
    const env = detectPlatformEnvironment();
    if (env.isNativeApp || env.isDesktopApp) {
      return DEFAULT_PUBLIC_WEB_ORIGIN;
    }
    return '';
  }

  // If configured URL matches current web origin, prefer relative paths to avoid redundant cross-origin requests
  if (typeof window !== 'undefined' && window.location.origin) {
    try {
      const targetOrigin = new URL(configured).origin;
      if (targetOrigin === window.location.origin) {
        return '';
      }
    } catch {
      // Keep configured base URL as-is
    }
  }

  return configured;
}

export function isCloudBackendConfigured(): boolean {
  if (getApiBaseUrl()) return true;
  const env = detectPlatformEnvironment();
  if (env.isNativeApp || env.isDesktopApp) return false;
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') return false;
  return true;
}

export function getPublicWebOrigin(): string {
  const explicitOrigin = (import.meta.env.VITE_PUBLIC_WEB_ORIGIN || '').trim().replace(/\/+$/, '');
  if (explicitOrigin) return explicitOrigin;

  const apiBase = getApiBaseUrl();
  if (apiBase) return apiBase;

  if (typeof window !== 'undefined') {
    const origin = window.location.origin || '';
    const hostname = window.location.hostname || '';
    if (origin && hostname !== 'localhost' && hostname !== '127.0.0.1') {
      return origin.replace(/\/+$/, '');
    }
  }

  return DEFAULT_PUBLIC_WEB_ORIGIN;
}

export function buildPostShareUrl(authorName: string, shortId?: string): string {
  return `${getPublicWebOrigin()}/${encodeURIComponent(authorName)}/${shortId || ''}`;
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export async function parseJsonApiResponse<T = any>(
  response: Response,
  fallbackError = '接口请求失败，请稍后重试。'
): Promise<T> {
  const rawText = await response.text();
  const trimmed = rawText.trimStart();

  if (!trimmed) {
    if (!response.ok) {
      throw new Error(`${fallbackError}（HTTP ${response.status}）`);
    }
    return {} as T;
  }

  if (trimmed.startsWith('<')) {
    throw new Error(
      '未能连接到 AI 后端接口（返回了网页 HTML 而非 JSON）。请确认 Vercel 后端已部署 `/api/*` 接口，且移动端/桌面端打包已正确配置 `VITE_API_BASE_URL`。'
    );
  }

  let data: any;
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error(
      response.ok
        ? '后端返回了无法解析的响应格式，请稍后重试。'
        : `${fallbackError}（HTTP ${response.status}）`
    );
  }

  if (!response.ok) {
    throw new Error(data?.error || `${fallbackError}（HTTP ${response.status}）`);
  }

  return data as T;
}

export interface PostApiOptions {
  fallbackError?: string;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

function formatNetworkOrCorsError(url: string): Error {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return new Error('当前网络已断开，无法连接 AI 后端服务，请检查网络连接后重试。');
  }

  let targetLabel = url;
  try {
    if (/^https?:\/\//i.test(url)) {
      targetLabel = new URL(url).origin;
    }
  } catch {
    // Keep original label
  }

  return new Error(
    `请求后端接口失败（${targetLabel}），可能是跨域（CORS）预检未通过或网络连接受阻，请检查网络或确认服务端已完成最新部署。`
  );
}

export async function postApiJson<T = any>(
  path: string,
  body: unknown,
  options: PostApiOptions = {}
): Promise<T> {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = resolveApiUrl(normalizedPath);
  const requestInit: RequestInit = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    body: JSON.stringify(body),
    signal: options.signal,
  };

  try {
    const response = await fetch(url, requestInit);
    return await parseJsonApiResponse<T>(response, options.fallbackError);
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw err;
    }

    const isFetchTransportError =
      err instanceof TypeError ||
      /failed to fetch|networkerror|load failed|cors/i.test(String(err?.message || ''));

    if (!isFetchTransportError) {
      throw err;
    }

    // If cross-origin fetch failed on an HTTP/HTTPS web host (e.g. AI Studio preview server), try same-origin /api/* once
    const env = detectPlatformEnvironment();
    const canTrySameOriginFallback =
      url !== normalizedPath &&
      !env.isNativeApp &&
      !env.isDesktopApp &&
      typeof window !== 'undefined' &&
      /^https?:$/i.test(window.location.protocol) &&
      (typeof navigator === 'undefined' || navigator.onLine !== false);

    if (canTrySameOriginFallback) {
      try {
        const fallbackResp = await fetch(normalizedPath, requestInit);
        const contentType = fallbackResp.headers.get('content-type') || '';
        if (contentType.toLowerCase().includes('application/json')) {
          return await parseJsonApiResponse<T>(fallbackResp, options.fallbackError);
        }
      } catch {
        // Ignore fallback failure and surface clear CORS/network message below
      }
    }

    throw formatNetworkOrCorsError(url);
  }
}
