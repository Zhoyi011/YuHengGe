export function getApiBaseUrl(): string {
  const raw = import.meta.env.VITE_API_BASE_URL || '';
  return raw.trim().replace(/\/+$/, '');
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

export async function postApiJson<T = any>(
  path: string,
  body: unknown,
  options: PostApiOptions = {}
): Promise<T> {
  const url = resolveApiUrl(path);
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    body: JSON.stringify(body),
    signal: options.signal,
  });

  return parseJsonApiResponse<T>(response, options.fallbackError);
}
