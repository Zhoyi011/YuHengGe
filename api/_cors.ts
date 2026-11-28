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
const RUN_APP_REGEX = /^https:\/\/[a-z0-9-]+\.run\.app$/i;

export function isAllowedCorsOrigin(origin: string): boolean {
  const normalized = origin.trim().replace(/\/+$/, "");
  if (!normalized) return false;
  if (EXACT_ALLOWED_ORIGINS.has(normalized)) return true;
  if (LOCALHOST_PORT_REGEX.test(normalized)) return true;
  if (VERCEL_PREVIEW_REGEX.test(normalized)) return true;
  if (RUN_APP_REGEX.test(normalized)) return true;
  return false;
}

function getOriginHeader(req: ApiRequest): string {
  const raw = req.headers?.origin ?? req.headers?.Origin;
  if (Array.isArray(raw)) return raw[0] || "";
  return typeof raw === "string" ? raw : "";
}

/**
 * Applies strict origin-allowlisted CORS headers and handles OPTIONS preflight.
 * Returns `true` if the response has already been sent (e.g. OPTIONS or rejected origin).
 */
export function applyApiCors(req: ApiRequest, res: ApiResponse): boolean {
  const origin = getOriginHeader(req);
  res.setHeader?.("Vary", "Origin");

  if (origin) {
    if (!isAllowedCorsOrigin(origin)) {
      if (req.method === "OPTIONS") {
        res.status(403).json({ error: "不允许的跨域来源请求。" });
        return true;
      }
      res.status(403).json({ error: "不允许的跨域来源请求。" });
      return true;
    }

    res.setHeader?.("Access-Control-Allow-Origin", origin);
    res.setHeader?.("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader?.("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader?.("Access-Control-Max-Age", "86400");
  }

  if (req.method === "OPTIONS") {
    if (typeof res.end === "function") {
      res.status(204).end();
    } else {
      res.status(204).json({});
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
