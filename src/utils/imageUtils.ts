/**
 * Shared image compatibility, validation, compression, and CORS-safe loading utilities.
 * Supports PNG, JPG/JPEG, WebP, GIF, AVIF, BMP, SVG, and HEIC/HEIF inputs.
 */

export const IMAGE_ACCEPT_TYPES =
  'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp,image/svg+xml,image/heic,image/heif,.png,.jpg,.jpeg,.webp,.gif,.avif,.bmp,.svg,.heic,.heif';

const SUPPORTED_EXT_REGEX = /\.(png|jpe?g|webp|gif|avif|bmp|svg|heic|heif)$/i;

export function isSupportedImageFile(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) return true;
  return SUPPORTED_EXT_REGEX.test(file.name || '');
}

export function normalizeImageUrl(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/') || trimmed.startsWith('blob:')) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    return trimmed;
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
 * Loads an image cleanly for canvas pixel operations (cropping, rotation, export).
 * Attempts direct CORS first, then fetch-to-blob fallback for remote URLs.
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
    // Fallback: try fetching as blob with CORS mode
    try {
      const response = await fetch(src, { mode: 'cors' });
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
      throw new Error('CORS_BLOCKED');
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

  // Opaque image: try WebP then JPEG stepping down quality to respect Firestore 1MB doc budget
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
