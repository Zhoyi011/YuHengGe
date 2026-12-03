import {
  isSupportedImageFile,
  normalizeImageUrl,
  processImageFileForWeb,
} from './imageUtils';

export const DEFAULT_CLOUDINARY_CLOUD_NAME = 'rneqomyp';
export const DEFAULT_CLOUDINARY_UPLOAD_PRESET = 'yuhengge_global';
export const DEFAULT_AVATAR_FALLBACK_URL =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80';

export type CloudinaryUploadScene =
  | 'avatar'
  | 'cover'
  | 'post'
  | 'series'
  | 'report'
  | 'general'
  | 'other';

export const CLOUDINARY_FOLDER_MAP: Record<CloudinaryUploadScene, string> = {
  avatar: 'yuhengge/avatars',
  cover: 'yuhengge/covers',
  post: 'yuhengge/posts',
  series: 'yuhengge/series',
  report: 'yuhengge/reports',
  general: 'yuhengge/general',
  other: 'yuhengge/general',
};

export interface CloudinaryConfig {
  cloudName: string;
  uploadPreset: string;
  isConfigured: boolean;
}

export interface CloudinaryUploadOptions {
  scene?: CloudinaryUploadScene;
  folder?: string;
  filename?: string;
  maxDimension?: number;
  maxBytes?: number;
}

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
  folder: string;
  width?: number;
  height?: number;
  format?: string;
  bytes?: number;
}

export interface CloudinaryOptimizeOptions {
  width?: number;
  height?: number;
  quality?: number | 'auto' | 'auto:good' | 'auto:best' | 'auto:eco';
  crop?: 'fill' | 'scale' | 'fit' | 'thumb' | 'limit';
}

const DATA_IMAGE_PREFIX_REGEX = /^\s*data:image\//i;
const DATA_IMAGE_INLINE_REGEX = /data:image\/[a-z0-9.+-]+;base64,/i;
const CLOUDINARY_TRANSFORM_SEGMENT_REGEX =
  /^(?:[a-z]{1,3}_[^/,]+)(?:,[a-z]{1,3}_[^/,]+)*$/i;

export function getCloudinaryConfig(): CloudinaryConfig {
  const cloudName =
    (import.meta.env.VITE_CLOUDINARY_CLOUD_NAME as string | undefined)?.trim() ||
    DEFAULT_CLOUDINARY_CLOUD_NAME;
  const uploadPreset =
    (import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET as string | undefined)?.trim() ||
    DEFAULT_CLOUDINARY_UPLOAD_PRESET;

  return {
    cloudName,
    uploadPreset,
    isConfigured: Boolean(cloudName && uploadPreset),
  };
}

export function resolveCloudinaryFolder(options?: {
  scene?: CloudinaryUploadScene;
  folder?: string;
}): string {
  const explicit = (options?.folder || '').trim();
  if (explicit) {
    const cleaned = explicit
      .replace(/\\/g, '/')
      .split('/')
      .map((seg) => seg.trim())
      .filter((seg) => seg && seg !== '.' && seg !== '..')
      .join('/');
    if (cleaned) return cleaned;
  }

  return CLOUDINARY_FOLDER_MAP[options?.scene || 'other'];
}

export function isDataImageUri(value?: string | null): boolean {
  return DATA_IMAGE_PREFIX_REGEX.test(value || '');
}

export function containsDataImageUri(text?: string | null): boolean {
  return DATA_IMAGE_INLINE_REGEX.test(text || '');
}

export function isPersistedImageUrl(raw?: string | null): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  if (isDataImageUri(trimmed) || /^blob:/i.test(trimmed)) {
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
  if (isDataImageUri(trimmed) || /^blob:/i.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

export function assertNoDataImageUri(
  value: string | string[] | null | undefined,
  fieldLabel: string
): void {
  if (!value) return;
  if (Array.isArray(value)) {
    if (value.some((item) => isDataImageUri(item))) {
      throw new Error(`${fieldLabel}包含未上传的 Base64 本地图片数据，请通过图片上传后重试`);
    }
    return;
  }
  if (isDataImageUri(value)) {
    throw new Error(`${fieldLabel}包含未上传的 Base64 本地图片数据，请通过图片上传后重试`);
  }
}

export function assertSafeMarkdownImages(
  markdown: string | null | undefined,
  fieldLabel = '正文内容'
): void {
  if (!markdown) return;
  if (containsDataImageUri(markdown)) {
    throw new Error(
      `${fieldLabel}包含 Base64 本地图片编码，请改用编辑器图片上传或外链图片后再保存发布`
    );
  }
}

export function isCloudinaryImageUrl(url?: string | null): boolean {
  if (!url) return false;
  return url.includes('res.cloudinary.com') && url.includes('/upload/');
}

function splitCloudinaryUploadUrl(url: string): { prefix: string; suffix: string } | null {
  if (!isCloudinaryImageUrl(url)) return null;
  const idx = url.indexOf('/upload/');
  if (idx === -1) return null;
  const prefix = url.slice(0, idx + '/upload/'.length);
  const suffix = url.slice(idx + '/upload/'.length);
  if (!suffix) return null;
  return { prefix, suffix };
}

export function optimizeCloudinaryImageUrl(
  url: string,
  options: CloudinaryOptimizeOptions = {}
): string {
  const split = splitCloudinaryUploadUrl(url);
  if (!split) return url;

  const firstSegment = split.suffix.split('/')[0] || '';
  if (CLOUDINARY_TRANSFORM_SEGMENT_REGEX.test(firstSegment)) {
    return url;
  }

  const { width, height, quality = 'auto:best', crop = 'fill' } = options;
  const qualityParam =
    typeof quality === 'number'
      ? `q_${Math.max(1, Math.min(100, Math.round(quality)))}`
      : quality === 'auto'
        ? 'q_auto:best'
        : `q_${quality}`;

  const transforms: string[] = ['f_auto', qualityParam];
  if (width && width > 0) {
    transforms.push(`w_${Math.round(width)}`);
  }
  if (height && height > 0) {
    transforms.push(`h_${Math.round(height)}`);
  }
  if ((width || height) && crop) {
    transforms.push(`c_${crop}`);
  }

  return `${split.prefix}${transforms.join(',')}/${split.suffix}`;
}

export function getCloudinaryPlaceholderUrl(url: string): string {
  const split = splitCloudinaryUploadUrl(url);
  if (!split) return '';
  const firstSegment = split.suffix.split('/')[0] || '';
  if (CLOUDINARY_TRANSFORM_SEGMENT_REGEX.test(firstSegment)) {
    const rest = split.suffix.slice(firstSegment.length + 1);
    if (!rest) return '';
    return `${split.prefix}f_auto,q_10,w_40,e_blur:800/${rest}`;
  }
  return `${split.prefix}f_auto,q_10,w_40,e_blur:800/${split.suffix}`;
}

export function getDisplayImageUrl(
  url?: string | null,
  options: CloudinaryOptimizeOptions & { fallback?: string } = {}
): string {
  const normalized = normalizeImageUrl(url || '');
  if (!normalized) {
    return options.fallback ?? '';
  }

  if (isCloudinaryImageUrl(normalized)) {
    return optimizeCloudinaryImageUrl(normalized, options);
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

async function prepareUploadFile(
  input: File | Blob | string,
  options: CloudinaryUploadOptions
): Promise<File> {
  const defaultName = options.filename || `upload_${Date.now()}`;

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      throw new Error('请选择或提供有效图片后再上传');
    }
    if (isDataImageUri(trimmed)) {
      return dataUrlToFile(trimmed, defaultName);
    }
    try {
      const res = await fetch(trimmed, { mode: 'cors' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const ext = blob.type.split('/')[1]?.replace('+xml', '') || 'webp';
      return new File([blob], `${defaultName}.${ext}`, {
        type: blob.type || 'image/webp',
      });
    } catch {
      throw new Error('无法读取该外部图片像素，请改用本地图片上传');
    }
  }

  if (input instanceof File) {
    if (!isSupportedImageFile(input)) {
      throw new Error('仅支持 PNG、JPG、WebP、GIF、AVIF、BMP、SVG 等图片格式');
    }
    if (input.size > 20 * 1024 * 1024) {
      throw new Error('单张图片请勿超过 20MB');
    }

    const needsClientNormalization =
      input.size > 8 * 1024 * 1024 ||
      /\.(heic|heif|bmp)$/i.test(input.name || '') ||
      /^image\/(heic|heif|bmp)$/i.test(input.type || '');

    if (needsClientNormalization) {
      const processed = await processImageFileForWeb(input, {
        maxDimension: options.maxDimension ?? 1800,
        maxBytes: options.maxBytes ?? 4 * 1024 * 1024,
        quality: 0.9,
      });
      const baseName = input.name.replace(/\.[^/.]+$/, '') || defaultName;
      return dataUrlToFile(processed.dataUrl, baseName);
    }

    return input;
  }

  const ext = input.type.split('/')[1]?.replace('+xml', '') || 'webp';
  return new File([input], `${defaultName}.${ext}`, {
    type: input.type || 'image/webp',
  });
}

export async function uploadImageToCloudinary(
  input: File | Blob | string,
  options: CloudinaryUploadOptions = {}
): Promise<CloudinaryUploadResult> {
  const { cloudName, uploadPreset } = getCloudinaryConfig();
  if (!cloudName) {
    throw new Error('尚未配置 Cloudinary Cloud Name（VITE_CLOUDINARY_CLOUD_NAME）');
  }
  if (!uploadPreset) {
    throw new Error(
      '尚未配置全局 Cloudinary Upload Preset（环境变量 VITE_CLOUDINARY_UPLOAD_PRESET），暂时无法上传图片'
    );
  }

  const folder = resolveCloudinaryFolder({
    scene: options.scene,
    folder: options.folder,
  });
  const fileToUpload = await prepareUploadFile(input, options);

  const formData = new FormData();
  formData.append('file', fileToUpload);
  formData.append('upload_preset', uploadPreset);
  formData.append('folder', folder);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`;
  const response = await fetch(endpoint, {
    method: 'POST',
    body: formData,
  });

  const payload = (await response.json().catch(() => ({}))) as {
    secure_url?: string;
    public_id?: string;
    folder?: string;
    width?: number;
    height?: number;
    format?: string;
    bytes?: number;
    error?: { message?: string };
  };

  if (!response.ok) {
    const rawMsg = payload?.error?.message || `图床上传失败（HTTP ${response.status}）`;
    if (/unsigned/i.test(rawMsg) || /preset/i.test(rawMsg)) {
      throw new Error(`Cloudinary Upload Preset 无效或未开启 Unsigned 模式：${rawMsg}`);
    }
    throw new Error(rawMsg);
  }

  const secureUrl = typeof payload.secure_url === 'string' ? payload.secure_url.trim() : '';
  if (!secureUrl || !/^https:\/\//i.test(secureUrl) || isDataImageUri(secureUrl)) {
    throw new Error('Cloudinary 未返回有效的安全图片地址（secure_url）');
  }

  return {
    secureUrl,
    publicId: String(payload.public_id || ''),
    folder: String(payload.folder || folder),
    width: payload.width,
    height: payload.height,
    format: payload.format,
    bytes: payload.bytes,
  };
}
