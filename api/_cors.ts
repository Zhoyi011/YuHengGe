export interface ApiRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface ApiResponse {
  setHeader?: (name: string, value: string) => void;
  status: (code: number) => ApiResponse;
  json: (data: unknown) => void;
  end?: (body?: string) => void;
}

const EXACT_ALLOWED_ORIGINS = new Set([
  "https://yuhengge.vercel.app",
  "https://localhost",
  "http://localhost",
  "capacitor://localhost",
  "ionic://localhost",
]);

const LOCALHOST_PORT_REGEX = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/i;
const VERCEL_PREVIEW_REGEX = /^https:\/\/yuhengge(?:-[a-z0-9-]+)?\.vercel\.app$/i;
const RUN_APP_REGEX = /^https:\/\/(?:[a-z0-9-]+\.)+run\.app$/i;

export function isAllowedCorsOrigin(origin: string): boolean {
  const normalized = origin.trim().replace(/\/+$/, "");
  if (!normalized || normalized === "null") return true;
  if (EXACT_ALLOWED_ORIGINS.has(normalized)) return true;
  if (LOCALHOST_PORT_REGEX.test(normalized)) return true;
  if (VERCEL_PREVIEW_REGEX.test(normalized)) return true;
  if (RUN_APP_REGEX.test(normalized)) return true;
  return false;
}

export function setApiCorsHeaders(_req: ApiRequest, res: ApiResponse): void {
  res.setHeader?.("Access-Control-Allow-Origin", "*");
  res.setHeader?.("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader?.(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Requested-With"
  );
  res.setHeader?.("Access-Control-Max-Age", "86400");
}

/**
 * Applies CORS headers uniformly across all /api/* responses and terminates OPTIONS preflight immediately.
 * Returns `true` if the response has already been sent.
 */
export function applyApiCors(req: ApiRequest, res: ApiResponse): boolean {
  setApiCorsHeaders(req, res);

  if (req.method?.toUpperCase() === "OPTIONS") {
    if (typeof res.end === "function") {
      res.status(200).end();
    } else {
      res.status(200).json({ ok: true });
    }
    return true;
  }

  return false;
}

export function parseRequestBody(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  if (typeof raw === "object") {
    return raw as Record<string, any>;
  }
  return {};
}
