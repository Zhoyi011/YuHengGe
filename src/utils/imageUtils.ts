/**
 * Shared image compatibility, validation, compression, Base64 conversion,
 * and CORS-safe loading utilities.
 * Supports PNG, JPG/JPEG, WebP, GIF, AVIF, BMP, SVG, and HEIC/HEIF inputs.
 */

import { postApiJson } from './apiClient';

export const IMAGE_ACCEPT_TYPES =
  'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp,image/svg+xml,image/heic,image/heif,.png,.jpg,.jpeg,.webp,.gif,.avif,.bmp,.svg,.heic,.heif';

export const DEFAULT_AVATAR_FALLBACK_URL =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80';

export type ImageUploadScene =
  | 'avatar'
  | 'cover'
  | 'post'
  | 'series'
  | 'report'
  | 'general'
  | 'other';

export interface ImageOptimizeOptions {
  width?: number;
  height?: number;
  quality?: number | 'auto' | 'auto:good' | 'auto:best' | 'auto:eco';
  crop?: 'fill' | 'scale' | 'fit' | 'thumb' | 'limit';
}

export interface Base64ImageConvertOptions {
  scene?: ImageUploadScene;
  maxDimension?: number;
  maxBytes?: number;
  quality?: number;
  filename?: string;
}

export interface Base64ImageConvertResult {
  dataUrl: string;
  width?: number;
  height?: number;
  bytes: number;
}

const SUPPORTED_EXT_REGEX = /\.(png|jpe?g|webp|gif|avif|bmp|svg|heic|heif)$/i;
const DATA_IMAGE_PREFIX_REGEX = /^\s*data:image\/[a-z0-9.+-]+(?:;[^,]*)?,/i;
const DATA_IMAGE_INLINE_REGEX = /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/i;
const CLOUDINARY_TRANSFORM_SEGMENT_REGEX =
  /^(?:[a-z]{1,3}_[^/,]+)(?:,[a-z]{1,3}_[^/,]+)*$/i;

export function isSupportedImageFile(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) return true;
  return SUPPORTED_EXT_REGEX.test(file.name || '');
}

export function isDataImageUri(value?: string | null): boolean {
  const trimmed = (value || '').trim();
  if (!trimmed) return false;
  return DATA_IMAGE_PREFIX_REGEX.test(trimmed);
}

export function containsDataImageUri(text?: string | null): boolean {
  return DATA_IMAGE_INLINE_REGEX.test(text || '');
}

export function normalizeImageUrl(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (isDataImageUri(trimmed) || /^blob:/i.test(trimmed)) {
    return trimmed;
  }
  if (/^(?:javascript|vbscript|data):/i.test(trimmed)) {
    return '';
  }
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? '' : trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

/**
 * Validates that an image URL or Base64 Data URI is safe to persist in the database.
 * Allows compressed `data:image/*` Data URIs, `http(s)://` URLs, and safe relative `/` paths.
 * Rejects temporary `blob:` URLs and unsafe protocols (`javascript:`, `data:text/html`, etc.).
 */
export function isPersistedImageUrl(raw?: string | null): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  if (/^blob:/i.test(trimmed)) return false;

  if (isDataImageUri(trimmed)) {
    const commaIdx = trimmed.indexOf(',');
    return commaIdx !== -1 && trimmed.slice(commaIdx + 1).trim().length > 0;
  }

  if (/^(?:javascript|vbscript|data):/i.test(trimmed)) {
    return false;
  }

  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//');
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizePersistedImageUrl(raw?: string | null, fallback = ''): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallback;
  if (!isPersistedImageUrl(trimmed)) {
    return fallback;
  }
  return trimmed;
}

/**
 * Rejects temporary `blob:` object URLs and dangerous schemes (`javascript:`, non-image `data:`)
 * while permitting compressed `data:image/*` Base64 Data URIs and `http(s)://` URLs.
 */
export function assertSafePersistedImageUri(
  value: string | string[] | null | undefined,
  fieldLabel: string
): void {
  if (!value) return;
  const items = Array.isArray(value) ? value : [value];
  for (const item of items) {
    const trimmed = String(item || '').trim();
    if (!trimmed) continue;
    if (/^blob:/i.test(trimmed)) {
      throw new Error(`${fieldLabel}包含临时本地 blob 链接，请重新选择或上传图片后再保存`);
    }
    if (!isPersistedImageUrl(trimmed)) {
      throw new Error(`${fieldLabel}包含无效或不安全的图片地址，请重新上传后再试`);
    }
  }
}

export function assertSafeMarkdownImages(
  markdown: string | null | undefined,
  fieldLabel = '正文内容'
): void {
  if (!markdown) return;
  if (/!\[[^\]]*\]\(\s*(?:blob:|javascript:|vbscript:|data:(?!image\/))/i.test(markdown)) {
    throw new Error(`${fieldLabel}包含临时 blob 或不安全的图片链接，请替换为有效图片后保存`);
  }
}

export function getDisplayImageUrl(
  url?: string | null,
  options: ImageOptimizeOptions & { fallback?: string } = {}
): string {
  const normalized = normalizeImageUrl(url || '');
  if (!normalized) {
    return options.fallback ?? '';
  }

  if (normalized.includes('images.unsplash.com') && (options.width || options.height)) {
    try {
      const parsed = new URL(normalized);
      parsed.searchParams.set('auto', 'format');
      if (options.width) parsed.searchParams.set('w', String(Math.round(options.width)));
      if (options.height) parsed.searchParams.set('h', String(Math.round(options.height)));
      if (options.width && options.height) parsed.searchParams.set('fit', 'crop');
      return parsed.toString();
    } catch {
      return normalized;
    }
  }

  return normalized;
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('无法解析图片文件内容'));
      }
    };
    reader.onerror = () => reject(new Error('读取本地图片失败'));
    reader.readAsDataURL(file);
  });
}

export function dataUrlToFile(dataUrl: string, fallbackFilename: string): File {
  const trimmed = (dataUrl || '').trim();
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Base64 格式无效：缺少数据分隔逗号');
  }
  const header = trimmed.slice(0, commaIdx);
  const rawBody = trimmed.slice(commaIdx + 1).replace(/\s+/g, '');
  if (!/^data:image\//i.test(header)) {
    throw new Error('非 image/* Data URI，已跳过');
  }
  if (!/;base64$/i.test(header) && !/;base64;/i.test(header)) {
    throw new Error('暂仅支持 ;base64 编码的 Data URI 图片');
  }
  if (!rawBody) {
    throw new Error('Base64 内容为空，无法解析为图片');
  }

  const mimeMatch = header.match(/^data:(image\/[a-z0-9.+-]+)(?:;|,|$)/i);
  const mime = (mimeMatch ? mimeMatch[1] : 'image/png').toLowerCase();
  const extRaw = mime.split('/')[1]?.replace('+xml', '') || 'png';
  const ext = extRaw === 'jpeg' ? 'jpg' : extRaw;
  const normalizedName = fallbackFilename.includes('.')
    ? fallbackFilename
    : `${fallbackFilename}.${ext}`;

  let binary = '';
  try {
    binary = atob(rawBody);
  } catch {
    throw new Error('Base64 字符串损坏或包含非法字符，atob 解析失败');
  }
  if (!binary || binary.length === 0) {
    throw new Error('解码后的图片字节长度为 0，文件已损坏');
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], normalizedName, { type: mime });
}

function loadImageElement(src: string, useCrossOrigin = false): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCrossOrigin) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码或加载失败'));
    img.src = src;
  });
}

/**
 * Fetches an external image through the SSRF-protected backend proxy when direct browser CORS fails.
 */
async function fetchRemoteViaProxy(remoteUrl: string): Promise<string> {
  if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
    try {
      const sameOriginResp = await fetch('/api/proxy-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: remoteUrl }),
      });
      const ct = (sameOriginResp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('application/json')) {
        const payload = (await sameOriginResp.json().catch(() => ({}))) as {
          dataUrl?: string;
          error?: string;
        };
        if (sameOriginResp.ok && payload.dataUrl && isDataImageUri(payload.dataUrl)) {
          return payload.dataUrl;
        }
        if (
          (sameOriginResp.status === 404 || sameOriginResp.status === 410) &&
          /^HTTP (?:404|410)$/i.test(String(payload.error || '').trim())
        ) {
          throw new Error(String(payload.error));
        }
        if (sameOriginResp.status >= 400 && sameOriginResp.status !== 404 && payload.error) {
          throw new Error(payload.error);
        }
      }
    } catch (err: any) {
      if (/^HTTP (?:404|410)\b/i.test(String(err?.message || ''))) {
        throw err;
      }
      // Fall through to VITE_API_BASE_URL fallback below
    }
  }

  const payload = await postApiJson<{ dataUrl?: string }>('/api/proxy-image', {
    url: remoteUrl,
  });
  if (!payload?.dataUrl || !isDataImageUri(payload.dataUrl)) {
    throw new Error('图片代理未返回有效的 Base64 数据');
  }
  return payload.dataUrl;
}

/**
 * Loads an image cleanly for canvas pixel operations (cropping, rotation, export).
 * Attempts direct CORS first, then cache-bypassed fetch-to-blob, then server-side /api/proxy-image.
 */
export async function loadImageForCanvas(
  src: string
): Promise<{ image: HTMLImageElement; objectUrlToRevoke?: string }> {
  if (!src) {
    throw new Error('图片地址为空');
  }

  // Data URLs, blob URLs, and same-origin relative URLs never trigger CORS tainting
  if (src.startsWith('data:') || src.startsWith('blob:') || src.startsWith('/')) {
    const image = await loadImageElement(src, false);
    return { image };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('OFFLINE_EXTERNAL_IMAGE');
  }

  try {
    const image = await loadImageElement(src, true);
    if (!image.naturalWidth || !image.naturalHeight) {
      throw new Error('EMPTY_IMAGE');
    }
    return { image };
  } catch {
    // Fallback 1: fetch as blob with CORS mode & cache bypass (avoids cached non-CORS <img> poisoning)
    try {
      const fetchInit: RequestInit = {
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      };
      let response: Response;
      try {
        response = await fetch(src, fetchInit);
      } catch (firstErr) {
        const sep = src.includes('?') ? '&' : '?';
        response = await fetch(`${src}${sep}_cb=${Date.now()}`, fetchInit).catch(() => {
          throw firstErr;
        });
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      try {
        const image = await loadImageElement(objectUrl, false);
        return { image, objectUrlToRevoke: objectUrl };
      } catch (innerErr) {
        URL.revokeObjectURL(objectUrl);
        throw innerErr;
      }
    } catch {
      // Fallback 2: server-side SSRF-safe proxy endpoint
      try {
        const proxiedDataUrl = await fetchRemoteViaProxy(src);
        const image = await loadImageElement(proxiedDataUrl, false);
        return { image };
      } catch {
        throw new Error('CORS_BLOCKED');
      }
    }
  }
}

function canvasHasTransparency(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  try {
    // Sample down to save CPU on large canvases
    const stepX = Math.max(1, Math.floor(width / 64));
    const stepY = Math.max(1, Math.floor(height / 64));
    const data = ctx.getImageData(0, 0, width, height).data;
    for (let y = 0; y < height; y += stepY) {
      for (let x = 0; x < width; x += stepX) {
        const alpha = data[(y * width + x) * 4 + 3];
        if (alpha < 250) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function exportCanvasBestFormat(
  canvas: HTMLCanvasElement,
  options?: { preferTransparent?: boolean; maxBytes?: number; initialQuality?: number }
): string {
  const preferTransparent = options?.preferTransparent ?? false;
  const maxBytes = options?.maxBytes ?? 480 * 1024;
  const initialQuality = options?.initialQuality ?? 0.9;

  const ctx = canvas.getContext('2d');
  const hasAlpha = preferTransparent && ctx ? canvasHasTransparency(ctx, canvas.width, canvas.height) : false;

  if (hasAlpha) {
    // Try WebP lossless/high-quality first (supports alpha and compresses much better than PNG)
    const webp = canvas.toDataURL('image/webp', initialQuality);
    if (webp.startsWith('data:image/webp') && webp.length <= maxBytes * 1.37) {
      return webp;
    }
    const png = canvas.toDataURL('image/png');
    if (png.length <= maxBytes * 1.37) {
      return png;
    }
    return webp.startsWith('data:image/webp') ? webp : png;
  }

  // Opaque image: try WebP then JPEG stepping down quality to keep database payload compact
  let quality = initialQuality;
  const mime = canvas.toDataURL('image/webp', 0.8).startsWith('data:image/webp')
    ? 'image/webp'
    : 'image/jpeg';

  let result = canvas.toDataURL(mime, quality);
  while (result.length > maxBytes * 1.37 && quality > 0.45) {
    quality -= 0.1;
    result = canvas.toDataURL(mime, quality);
  }
  return result;
}

/**
 * Normalizes any uploaded/pasted/dropped image file into a web-safe, size-controlled Data URL
 * (preserving animated GIFs when compact, converting BMP/AVIF/SVG/oversized photos cleanly).
 */
export async function processImageFileForWeb(
  file: File,
  options?: { maxDimension?: number; maxBytes?: number; quality?: number }
): Promise<{ dataUrl: string; width?: number; height?: number }> {
  const maxDimension = options?.maxDimension ?? 1440;
  const maxBytes = options?.maxBytes ?? 420 * 1024;
  const quality = options?.quality ?? 0.88;

  const isGif = file.type === 'image/gif' || /\.gif$/i.test(file.name || '');
  const rawDataUrl = await readFileAsDataUrl(file);

  // Preserve animated GIFs when they fit safely inside document budget
  if (isGif && rawDataUrl.length <= maxBytes * 1.37) {
    return { dataUrl: rawDataUrl };
  }

  const isAlphaCandidate =
    file.type === 'image/png' ||
    file.type === 'image/webp' ||
    file.type === 'image/svg+xml' ||
    /\.(png|webp|svg)$/i.test(file.name || '');

  try {
    const img = await loadImageElement(rawDataUrl, false);
    const natW = img.naturalWidth || 800;
    const natH = img.naturalHeight || 800;

    // If already compact and within bounds (and standard web MIME), keep original fidelity
    if (
      !isGif &&
      (file.type === 'image/jpeg' || file.type === 'image/png' || file.type === 'image/webp') &&
      natW <= maxDimension &&
      natH <= maxDimension &&
      rawDataUrl.length <= maxBytes * 1.37
    ) {
      return { dataUrl: rawDataUrl, width: natW, height: natH };
    }

    let targetW = natW;
    let targetH = natH;
    if (targetW > maxDimension || targetH > maxDimension) {
      const ratio = targetW / targetH;
      if (ratio >= 1) {
        targetW = maxDimension;
        targetH = Math.max(1, Math.round(maxDimension / ratio));
      } else {
        targetH = maxDimension;
        targetW = Math.max(1, Math.round(maxDimension * ratio));
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { dataUrl: rawDataUrl };
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const normalized = exportCanvasBestFormat(canvas, {
      preferTransparent: isAlphaCandidate,
      maxBytes,
      initialQuality: quality,
    });
    return { dataUrl: normalized, width: targetW, height: targetH };
  } catch {
    throw new Error('当前浏览器暂不支持直接解码此图片格式，建议转换为 PNG、JPG 或 WebP 后上传。');
  }
}

export function getSceneCompressionDefaults(
  scene?: ImageUploadScene,
  maxDimensionOverride?: number,
  maxBytesOverride?: number
): { maxDimension: number; maxBytes: number; quality: number } {
  let defaults = { maxDimension: 1440, maxBytes: 420 * 1024, quality: 0.88 };
  if (scene === 'avatar') {
    defaults = { maxDimension: 512, maxBytes: 180 * 1024, quality: 0.88 };
  } else if (scene === 'cover' || scene === 'series') {
    defaults = { maxDimension: 1200, maxBytes: 380 * 1024, quality: 0.88 };
  } else if (scene === 'report') {
    defaults = { maxDimension: 1440, maxBytes: 420 * 1024, quality: 0.86 };
  }

  return {
    maxDimension: maxDimensionOverride ?? defaults.maxDimension,
    maxBytes: maxBytesOverride ?? defaults.maxBytes,
    quality: defaults.quality,
  };
}

export function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const base64Body = dataUrl.slice(commaIdx + 1);
  return Math.round((base64Body.length * 3) / 4);
}

function stripCloudinaryTransformFromUrl(url: string): string | null {
  if (!url.includes('res.cloudinary.com') || !url.includes('/upload/')) {
    return null;
  }
  const idx = url.indexOf('/upload/');
  const prefix = url.slice(0, idx + '/upload/'.length);
  const suffix = url.slice(idx + '/upload/'.length);
  const segments = suffix.split('/');
  if (segments.length <= 1) return null;
  if (!CLOUDINARY_TRANSFORM_SEGMENT_REGEX.test(segments[0])) {
    return null;
  }
  const cleanSuffix = segments.slice(1).join('/');
  return cleanSuffix ? `${prefix}${cleanSuffix}` : null;
}

function guessMimeFromUrl(url: string): string {
  const clean = url.split('?')[0].toLowerCase();
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.gif')) return 'image/gif';
  if (clean.endsWith('.avif')) return 'image/avif';
  if (clean.endsWith('.svg')) return 'image/svg+xml';
  if (clean.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

async function fetchRemoteUrlToFile(remoteUrl: string, baseName: string): Promise<File> {
  const fetchInit: RequestInit = {
    mode: 'cors',
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  };

  let response: Response;
  try {
    response = await fetch(remoteUrl, fetchInit);
  } catch (firstErr) {
    const sep = remoteUrl.includes('?') ? '&' : '?';
    response = await fetch(`${remoteUrl}${sep}_cb=${Date.now()}`, fetchInit).catch(() => {
      throw firstErr;
    });
  }

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const blob = await response.blob();
  if (!blob || blob.size === 0) {
    throw new Error('远程图片返回内容为空（0 bytes）');
  }
  const resolvedType =
    blob.type && blob.type.startsWith('image/') ? blob.type : guessMimeFromUrl(remoteUrl);
  const extRaw = resolvedType.split('/')[1]?.replace('+xml', '') || 'webp';
  const ext = extRaw === 'jpeg' ? 'jpg' : extRaw;
  return new File([blob], `${baseName}.${ext}`, { type: resolvedType });
}

/**
 * Fetches a remote image URL (such as a legacy Cloudinary asset) and converts it
 * into a size-controlled Base64 Data URI ready to persist in Supabase.
 */
export async function fetchRemoteImageAsBase64(
  remoteUrl: string,
  options: Base64ImageConvertOptions = {}
): Promise<Base64ImageConvertResult> {
  const trimmed = (remoteUrl || '').trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) {
    throw new Error('远程图片链接格式无效');
  }

  const compression = getSceneCompressionDefaults(
    options.scene,
    options.maxDimension,
    options.maxBytes
  );
  const baseName = options.filename || `img_${Date.now()}`;

  const candidates: string[] = [];
  const rawOriginal = stripCloudinaryTransformFromUrl(trimmed);
  if (rawOriginal && rawOriginal !== trimmed) {
    candidates.push(rawOriginal);
  }
  candidates.push(trimmed);

  let lastError: unknown = null;
  let allDefinitiveMissing = true;

  // 1. Direct browser CORS fetch (with no-store cache bypass)
  for (const candidateUrl of candidates) {
    try {
      const file = await fetchRemoteUrlToFile(candidateUrl, baseName);
      const processed = await processImageFileForWeb(file, {
        maxDimension: compression.maxDimension,
        maxBytes: compression.maxBytes,
        quality: options.quality ?? compression.quality,
      });
      if (!isDataImageUri(processed.dataUrl)) {
        throw new Error('图片转换结果非有效 Base64 Data URI');
      }
      return {
        dataUrl: processed.dataUrl,
        width: processed.width,
        height: processed.height,
        bytes: estimateDataUrlBytes(processed.dataUrl),
      };
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (!/^HTTP (?:404|410)\b/i.test(msg)) {
        allDefinitiveMissing = false;
      }
    }
  }

  if (!allDefinitiveMissing) {
    // 2. Server-side /api/proxy-image fallback (bypasses third-party CORS restrictions cleanly)
    for (const candidateUrl of candidates) {
      try {
        const proxiedDataUrl = await fetchRemoteViaProxy(candidateUrl);
        const file = dataUrlToFile(proxiedDataUrl, baseName);
        const processed = await processImageFileForWeb(file, {
          maxDimension: compression.maxDimension,
          maxBytes: compression.maxBytes,
          quality: options.quality ?? compression.quality,
        });
        if (!isDataImageUri(processed.dataUrl)) {
          throw new Error('图片转换结果非有效 Base64 Data URI');
        }
        return {
          dataUrl: processed.dataUrl,
          width: processed.width,
          height: processed.height,
          bytes: estimateDataUrlBytes(processed.dataUrl),
        };
      } catch (err) {
        lastError = err;
      }
    }

    // 3. Canvas fallback (in case browser <img> loads where fetch failed)
    for (const candidateUrl of candidates) {
      let revokeUrl: string | undefined;
      try {
        const loaded = await loadImageForCanvas(candidateUrl);
        revokeUrl = loaded.objectUrlToRevoke;
        const img = loaded.image;
        const natW = img.naturalWidth || 800;
        const natH = img.naturalHeight || 800;
        let targetW = natW;
        let targetH = natH;
        if (targetW > compression.maxDimension || targetH > compression.maxDimension) {
          const ratio = targetW / targetH;
          if (ratio >= 1) {
            targetW = compression.maxDimension;
            targetH = Math.max(1, Math.round(compression.maxDimension / ratio));
          } else {
            targetH = compression.maxDimension;
            targetW = Math.max(1, Math.round(compression.maxDimension * ratio));
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('无法创建 Canvas 上下文');
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const dataUrl = exportCanvasBestFormat(canvas, {
          preferTransparent: true,
          maxBytes: compression.maxBytes,
          initialQuality: options.quality ?? compression.quality,
        });
        return {
          dataUrl,
          width: targetW,
          height: targetH,
          bytes: estimateDataUrlBytes(dataUrl),
        };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (errMsg !== 'CORS_BLOCKED' || !lastError) {
          lastError = err;
        }
      } finally {
        if (revokeUrl) {
          URL.revokeObjectURL(revokeUrl);
        }
      }
    }
  }

  const msg = lastError instanceof Error ? lastError.message : String(lastError || '拉取远程图片失败');
  throw new Error(`无法抓取远程图片：${msg}`);
}

/**
 * Unified local image processor: converts any File, Blob, Data URI, or external URL
 * into a size-controlled Base64 Data URI without uploading to any third-party host.
 */
export async function convertImageInputToBase64(
  input: File | Blob | string,
  options: Base64ImageConvertOptions = {}
): Promise<Base64ImageConvertResult> {
  const compression = getSceneCompressionDefaults(
    options.scene,
    options.maxDimension,
    options.maxBytes
  );
  const quality = options.quality ?? compression.quality;
  const baseName = options.filename || `upload_${Date.now()}`;

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      throw new Error('请选择或提供有效图片');
    }
    if (isDataImageUri(trimmed)) {
      const file = dataUrlToFile(trimmed, baseName);
      const processed = await processImageFileForWeb(file, {
        maxDimension: compression.maxDimension,
        maxBytes: compression.maxBytes,
        quality,
      });
      return {
        dataUrl: processed.dataUrl,
        width: processed.width,
        height: processed.height,
        bytes: estimateDataUrlBytes(processed.dataUrl),
      };
    }
    return fetchRemoteImageAsBase64(trimmed, options);
  }

  if (input instanceof File) {
    if (!isSupportedImageFile(input)) {
      throw new Error('仅支持 PNG、JPG、WebP、GIF、AVIF、BMP、SVG 等图片格式');
    }
    if (input.size > 20 * 1024 * 1024) {
      throw new Error('单张图片请勿超过 20MB');
    }
    const processed = await processImageFileForWeb(input, {
      maxDimension: compression.maxDimension,
      maxBytes: compression.maxBytes,
      quality,
    });
    return {
      dataUrl: processed.dataUrl,
      width: processed.width,
      height: processed.height,
      bytes: estimateDataUrlBytes(processed.dataUrl),
    };
  }

  const ext = input.type.split('/')[1]?.replace('+xml', '') || 'webp';
  const wrapped = new File([input], `${baseName}.${ext}`, {
    type: input.type || 'image/webp',
  });
  const processed = await processImageFileForWeb(wrapped, {
    maxDimension: compression.maxDimension,
    maxBytes: compression.maxBytes,
    quality,
  });
  return {
    dataUrl: processed.dataUrl,
    width: processed.width,
    height: processed.height,
    bytes: estimateDataUrlBytes(processed.dataUrl),
  };
}
