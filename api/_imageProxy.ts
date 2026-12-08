import { lookup } from "node:dns/promises";
import net from "node:net";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB safety cap
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 15000;

export class ImageProxyError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ImageProxyError";
    this.status = status;
  }
}

function isDisallowedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isDisallowedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!ip) return true;

  if (net.isIPv4(ip)) {
    return isDisallowedIpv4(ip);
  }

  if (net.isIPv6(ip)) {
    const bare = ip.split("%")[0];
    if (bare === "::" || bare === "::1") return true;
    if (bare.startsWith("::ffff:")) {
      const mapped = bare.slice("::ffff:".length);
      if (net.isIPv4(mapped)) {
        return isDisallowedIpv4(mapped);
      }
      return true;
    }
    if (/^(?:fc|fd)/i.test(bare)) return true; // ULA fc00::/7
    if (/^fe[89ab]/i.test(bare)) return true; // Link-local fe80::/10
    if (/^ff/i.test(bare)) return true; // Multicast ff00::/8
    return false;
  }

  return true;
}

async function validateAndResolvePublicUrl(rawUrl: string): Promise<URL> {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new ImageProxyError("图片链接无效或过长", 400);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ImageProxyError("图片链接格式无效", 400);
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ImageProxyError("仅支持 http:// 或 https:// 协议的图片地址", 400);
  }
  if (parsed.username || parsed.password) {
    throw new ImageProxyError("不支持包含认证凭据的 URL", 400);
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata" ||
    host === "metadata.google.internal"
  ) {
    throw new ImageProxyError("不允许访问内网或本地地址", 403);
  }

  if (net.isIP(host) !== 0) {
    if (isDisallowedIp(host)) {
      throw new ImageProxyError("不允许访问受限或私有网络 IP", 403);
    }
    return parsed;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new ImageProxyError("远程图片域名解析失败", 502);
  }

  if (!records || records.length === 0) {
    throw new ImageProxyError("远程图片域名未解析到有效地址", 502);
  }

  for (const rec of records) {
    if (isDisallowedIp(rec.address)) {
      throw new ImageProxyError("目标域名指向受限内网地址，已拦截", 403);
    }
  }

  return parsed;
}

function detectImageMimeFromBuffer(buf: Buffer): string | null {
  if (buf.length < 4) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
    return "image/gif";
  }
  // WebP
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "image/webp";
  }
  // BMP
  if (buf[0] === 0x42 && buf[1] === 0x4d) {
    return "image/bmp";
  }
  // AVIF / HEIF (ftyp box)
  if (buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buf.subarray(8, 12).toString("ascii").toLowerCase();
    if (brand === "avif" || brand === "avis") return "image/avif";
    if (brand === "heic" || brand === "heix" || brand === "mif1") return "image/heic";
  }
  return null;
}

async function readResponseWithLimit(response: Response, maxBytes: number): Promise<Buffer> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new ImageProxyError("远程图片体积超过 10MB 上限", 413);
    }
  }

  if (!response.body) {
    const ab = await response.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new ImageProxyError("远程图片体积超过 10MB 上限", 413);
    }
    return Buffer.from(ab);
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // ignore cancel failure
      }
      throw new ImageProxyError("远程图片体积超过 10MB 上限", 413);
    }
    chunks.push(Buffer.from(value));
  }

  return Buffer.concat(chunks, total);
}

export async function proxyRemoteImageToDataUrl(rawUrl: string): Promise<{
  dataUrl: string;
  contentType: string;
  bytes: number;
}> {
  let currentUrl = await validateAndResolvePublicUrl(rawUrl);
  let response: Response | null = null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const res = await fetch(currentUrl.toString(), {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8,*/*;q=0.5",
        "User-Agent": "Mozilla/5.0 (compatible; YuHengGe-Image-Proxy/1.0)",
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        throw new ImageProxyError("远程服务器返回无效的重定向响应", 502);
      }
      if (hop === MAX_REDIRECTS) {
        throw new ImageProxyError("远程图片重定向次数过多", 502);
      }
      const nextRaw = new URL(location, currentUrl).toString();
      currentUrl = await validateAndResolvePublicUrl(nextRaw);
      continue;
    }

    response = res;
    break;
  }

  if (!response) {
    throw new ImageProxyError("未能获取远程图片响应", 502);
  }

  if (!response.ok) {
    if (response.status === 404 || response.status === 410) {
      throw new ImageProxyError(`HTTP ${response.status}`, response.status);
    }
    throw new ImageProxyError(`远程图床返回 HTTP ${response.status}`, 502);
  }

  const buffer = await readResponseWithLimit(response, MAX_IMAGE_BYTES);
  if (buffer.length === 0) {
    throw new ImageProxyError("远程图片内容为空（0 bytes）", 422);
  }

  const headerType = (response.headers.get("content-type") || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const sniffedMime = detectImageMimeFromBuffer(buffer);

  let finalMime = "";
  if (headerType.startsWith("image/")) {
    finalMime = headerType;
  } else if (sniffedMime) {
    finalMime = sniffedMime;
  } else {
    throw new ImageProxyError(
      `远程链接未返回有效图片内容（Content-Type: ${headerType || "unknown"}）`,
      415
    );
  }

  // Block SVG script risks when proxied from arbitrary external links unless explicit safe raster
  if (finalMime === "image/svg+xml" && !sniffedMime) {
    const headText = buffer.subarray(0, 512).toString("utf8");
    if (!headText.toLowerCase().includes("<svg")) {
      throw new ImageProxyError("远程 SVG 图片内容无效", 415);
    }
  }

  const base64 = buffer.toString("base64");
  return {
    dataUrl: `data:${finalMime};base64,${base64}`,
    contentType: finalMime,
    bytes: buffer.length,
  };
}
