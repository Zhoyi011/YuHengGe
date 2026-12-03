import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Check,
  X,
  RotateCcw,
  RotateCw,
  FlipHorizontal2,
  FlipVertical2,
  ZoomIn,
  ZoomOut,
  Grid3x3,
  Upload,
  AlertCircle,
  Loader2,
  Circle,
  Square,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  IMAGE_ACCEPT_TYPES,
  exportCanvasBestFormat,
  isSupportedImageFile,
  loadImageForCanvas,
  readFileAsDataUrl,
} from '../utils/imageUtils';
import { useOverlayBackHandler } from '../utils/backNavigation';

export type CropAspectPreset = 'free' | '1:1' | '4:3' | '16:9' | '3:4';

interface ImageCropperProps {
  imageSrc: string;
  onCropComplete: (croppedBase64: string) => void;
  onCancel: () => void;
  defaultAspectRatio?: CropAspectPreset;
  cropShape?: 'rect' | 'circle';
  title?: string;
  maxOutputDim?: number;
}

interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

type DragHandle =
  | 'move'
  | 'pan'
  | 'n'
  | 's'
  | 'e'
  | 'w'
  | 'nw'
  | 'ne'
  | 'sw'
  | 'se';

const ASPECT_OPTIONS: { label: string; value: CropAspectPreset; ratio: number | null }[] = [
  { label: '自由比例', value: 'free', ratio: null },
  { label: '1:1 方形', value: '1:1', ratio: 1 },
  { label: '16:9 封面', value: '16:9', ratio: 16 / 9 },
  { label: '4:3 横图', value: '4:3', ratio: 4 / 3 },
  { label: '3:4 竖图', value: '3:4', ratio: 3 / 4 },
];

export default function ImageCropper({
  imageSrc,
  onCropComplete,
  onCancel,
  defaultAspectRatio = 'free',
  cropShape = 'rect',
  title = '图片剪裁与调整',
  maxOutputDim = 1200,
}: ImageCropperProps) {
  const [sourceUrl, setSourceUrl] = useState(imageSrc);
  const [loadingImage, setLoadingImage] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Transform states
  const [aspectMode, setAspectMode] = useState<CropAspectPreset>(defaultAspectRatio);
  const [shapeMode, setShapeMode] = useState<'rect' | 'circle'>(cropShape);
  const [rotation, setRotation] = useState<number>(0); // 0, 90, 180, 270
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [showGrid, setShowGrid] = useState(true);

  // Geometry states
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [transformedDims, setTransformedDims] = useState({ width: 0, height: 0 });
  const [cropBox, setCropBox] = useState<RectBox>({ x: 0, y: 0, width: 0, height: 0 });

  // Refs
  const stageRef = useRef<HTMLDivElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const localFileRef = useRef<HTMLInputElement>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const transformedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const objectUrlRef = useRef<string | undefined>(undefined);

  // Pointer drag refs
  const dragStateRef = useRef<{
    mode: DragHandle | null;
    startX: number;
    startY: number;
    startCrop: RectBox;
    startPan: { x: number; y: number };
  }>({
    mode: null,
    startX: 0,
    startY: 0,
    startCrop: { x: 0, y: 0, width: 0, height: 0 },
    startPan: { x: 0, y: 0 },
  });

  useEffect(() => {
    setSourceUrl(imageSrc);
  }, [imageSrc]);

  useEffect(() => {
    setAspectMode(defaultAspectRatio);
    setShapeMode(cropShape);
  }, [defaultAspectRatio, cropShape]);

  // Compute rendered image rect inside stage given stageSize, transformedDims, zoom, and pan
  const getRenderedImageRect = useCallback(
    (
      sSize = stageSize,
      tDims = transformedDims,
      z = zoom,
      p = pan
    ): { left: number; top: number; width: number; height: number } => {
      if (sSize.width <= 0 || sSize.height <= 0 || tDims.width <= 0 || tDims.height <= 0) {
        return { left: 0, top: 0, width: 0, height: 0 };
      }

      const padding = 16;
      const availW = Math.max(80, sSize.width - padding * 2);
      const availH = Math.max(80, sSize.height - padding * 2);
      const stageRatio = availW / availH;
      const imgRatio = tDims.width / tDims.height;

      let baseW = availW;
      let baseH = availH;
      if (imgRatio > stageRatio) {
        baseH = availW / imgRatio;
      } else {
        baseW = availH * imgRatio;
      }

      const width = baseW * z;
      const height = baseH * z;
      const left = (sSize.width - width) / 2 + p.x;
      const top = (sSize.height - height) / 2 + p.y;
      return { left, top, width, height };
    },
    [stageSize, transformedDims, zoom, pan]
  );

  // Visible bounds = intersection of rendered image and stage
  const getClampBounds = useCallback(
    (imgRect: { left: number; top: number; width: number; height: number }, sSize = stageSize) => {
      const left = Math.max(0, imgRect.left);
      const top = Math.max(0, imgRect.top);
      const right = Math.min(sSize.width, imgRect.left + imgRect.width);
      const bottom = Math.min(sSize.height, imgRect.top + imgRect.height);
      return {
        left,
        top,
        right,
        bottom,
        width: Math.max(0, right - left),
        height: Math.max(0, bottom - top),
      };
    },
    [stageSize]
  );

  const getAspectRatioValue = (mode: CropAspectPreset): number | null => {
    const found = ASPECT_OPTIONS.find((item) => item.value === mode);
    return found ? found.ratio : null;
  };

  const resetCropBoxForBounds = useCallback(
    (bounds: { left: number; top: number; width: number; height: number }, mode: CropAspectPreset) => {
      if (bounds.width <= 0 || bounds.height <= 0) return;
      const targetRatio = getAspectRatioValue(mode);
      const marginFactor = 0.82;

      let w = bounds.width * marginFactor;
      let h = bounds.height * marginFactor;

      if (targetRatio) {
        if (w / h > targetRatio) {
          w = h * targetRatio;
        } else {
          h = w / targetRatio;
        }
      }

      w = Math.max(36, Math.min(bounds.width, w));
      h = Math.max(36, Math.min(bounds.height, h));

      setCropBox({
        x: bounds.left + (bounds.width - w) / 2,
        y: bounds.top + (bounds.height - h) / 2,
        width: w,
        height: h,
      });
    },
    []
  );

  // Observe stage resize across mobile rotation / desktop resize
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      setStageSize({ width: el.clientWidth, height: el.clientHeight });
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  // Load image with CORS-safe helper
  useEffect(() => {
    let active = true;
    setLoadingImage(true);
    setLoadError(null);

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = undefined;
    }

    loadImageForCanvas(sourceUrl)
      .then(({ image, objectUrlToRevoke }) => {
        if (!active) {
          if (objectUrlToRevoke) URL.revokeObjectURL(objectUrlToRevoke);
          return;
        }
        objectUrlRef.current = objectUrlToRevoke;
        loadedImageRef.current = image;
        setRotation(0);
        setFlipH(false);
        setFlipV(false);
        setZoom(1);
        setPan({ x: 0, y: 0 });
        setLoadingImage(false);
      })
      .catch((err: any) => {
        if (!active) return;
        loadedImageRef.current = null;
        setLoadingImage(false);
        if (err?.message === 'OFFLINE_EXTERNAL_IMAGE') {
          setLoadError('当前处于离线状态，无法加载网络外链图片进行裁剪。请联网后重试，或点击下方按钮选择本地图片文件。');
        } else if (err?.message === 'CORS_BLOCKED') {
          setLoadError('该外部图床启用了防盗链或跨域（CORS）限制，浏览器无法读取像素进行裁切。您可以直接点击下方「选择本地图片」替换上传，或改用允许跨域的图片链接。');
        } else {
          setLoadError('图片加载失败，请确认链接有效、图片未损坏，或选择本地图片文件进行裁剪。');
        }
      });

    return () => {
      active = false;
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = undefined;
      }
    };
  }, [sourceUrl]);

  // Build transformed offscreen canvas when image, rotation, or flips change
  const [transformedPreviewUrl, setTransformedPreviewUrl] = useState<string>('');
  useEffect(() => {
    const img = loadedImageRef.current;
    if (!img || loadingImage || loadError) return;

    const normRot = ((rotation % 360) + 360) % 360;
    const swap = normRot === 90 || normRot === 270;
    const outW = swap ? img.naturalHeight : img.naturalWidth;
    const outH = swap ? img.naturalWidth : img.naturalHeight;
    if (outW === 0 || outH === 0) return;

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    try {
      ctx.save();
      ctx.translate(outW / 2, outH / 2);
      ctx.rotate((normRot * Math.PI) / 180);
      ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
      ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
      ctx.restore();

      const previewUrl = canvas.toDataURL('image/png');
      transformedCanvasRef.current = canvas;
      setTransformedDims({ width: outW, height: outH });
      setTransformedPreviewUrl(previewUrl);
    } catch {
      transformedCanvasRef.current = null;
      setTransformedPreviewUrl('');
      setLoadError('该外部图床存在跨域像素安全限制，无法直接导出裁切结果。请点击下方「选择本地图片」替换上传。');
    }
  }, [loadingImage, loadError, rotation, flipH, flipV]);

  // Recenter cropBox when stageSize or transformedDims changes cleanly
  useEffect(() => {
    if (stageSize.width <= 0 || transformedDims.width <= 0) return;
    const imgRect = getRenderedImageRect(stageSize, transformedDims, zoom, pan);
    const bounds = getClampBounds(imgRect, stageSize);
    if (bounds.width <= 0 || bounds.height <= 0) return;

    setCropBox((prev) => {
      if (prev.width <= 0 || prev.height <= 0) {
        // Initial placement
        const targetRatio = getAspectRatioValue(aspectMode);
        let w = bounds.width * 0.82;
        let h = bounds.height * 0.82;
        if (targetRatio) {
          if (w / h > targetRatio) w = h * targetRatio;
          else h = w / targetRatio;
        }
        w = Math.max(36, Math.min(bounds.width, w));
        h = Math.max(36, Math.min(bounds.height, h));
        return {
          x: bounds.left + (bounds.width - w) / 2,
          y: bounds.top + (bounds.height - h) / 2,
          width: w,
          height: h,
        };
      }
      // Clamp existing cropBox inside updated bounds while preserving locked aspect ratio
      const targetRatio = getAspectRatioValue(aspectMode);
      let w = Math.min(prev.width, bounds.width);
      let h = Math.min(prev.height, bounds.height);
      if (targetRatio) {
        if (w / h > targetRatio) {
          w = h * targetRatio;
        } else {
          h = w / targetRatio;
        }
      }
      w = Math.max(36, Math.min(bounds.width, w));
      h = Math.max(36, Math.min(bounds.height, h));
      const x = Math.min(Math.max(prev.x, bounds.left), bounds.right - w);
      const y = Math.min(Math.max(prev.y, bounds.top), bounds.bottom - h);
      return { x, y, width: w, height: h };
    });
    // Only run on stageSize/transformedDims/zoom/pan updates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageSize.width, stageSize.height, transformedDims.width, transformedDims.height, zoom, pan.x, pan.y]);

  const renderedImgRect = getRenderedImageRect();
  const clampBounds = getClampBounds(renderedImgRect);

  // Draw live cropped preview canvas
  useEffect(() => {
    const srcCanvas = transformedCanvasRef.current;
    const preview = previewCanvasRef.current;
    if (!srcCanvas || !preview || renderedImgRect.width <= 0 || cropBox.width <= 0) return;

    const ctx = preview.getContext('2d');
    if (!ctx) return;

    const aspect = cropBox.width / cropBox.height;
    const targetW = 160;
    const targetH = Math.max(24, Math.round(targetW / aspect));
    preview.width = targetW;
    preview.height = targetH;

    const scaleX = srcCanvas.width / renderedImgRect.width;
    const scaleY = srcCanvas.height / renderedImgRect.height;

    const sx = Math.max(0, (cropBox.x - renderedImgRect.left) * scaleX);
    const sy = Math.max(0, (cropBox.y - renderedImgRect.top) * scaleY);
    const sw = Math.max(1, Math.min(srcCanvas.width - sx, cropBox.width * scaleX));
    const sh = Math.max(1, Math.min(srcCanvas.height - sy, cropBox.height * scaleY));

    ctx.clearRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, targetW, targetH);
  }, [cropBox, renderedImgRect, transformedDims]);

  // Clamp pan so image never leaves stage completely
  const clampPanValue = (nextPan: { x: number; y: number }, z = zoom) => {
    if (z <= 1) return { x: 0, y: 0 };
    const baseRect = getRenderedImageRect(stageSize, transformedDims, z, { x: 0, y: 0 });
    const maxPanX = Math.max(0, (baseRect.width - stageSize.width * 0.4) / 2);
    const maxPanY = Math.max(0, (baseRect.height - stageSize.height * 0.4) / 2);
    return {
      x: Math.max(-maxPanX, Math.min(maxPanX, nextPan.x)),
      y: Math.max(-maxPanY, Math.min(maxPanY, nextPan.y)),
    };
  };

  // Pointer handlers (mouse, touch, stylus unified)
  const beginDrag = (mode: DragHandle, e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    dragStateRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...cropBox },
      startPan: { ...pan },
    };
  };

  const onPointerMoveHandler = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragStateRef.current;
    if (!drag.mode) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;

    if (drag.mode === 'pan') {
      setPan(clampPanValue({ x: drag.startPan.x + dx, y: drag.startPan.y + dy }));
      return;
    }

    const bounds = clampBounds;
    if (bounds.width <= 0 || bounds.height <= 0) return;

    const s = drag.startCrop;
    const minSize = 36;
    const ratio = getAspectRatioValue(aspectMode);
    let next = { ...s };

    if (drag.mode === 'move') {
      next.x = Math.min(Math.max(s.x + dx, bounds.left), bounds.right - s.width);
      next.y = Math.min(Math.max(s.y + dy, bounds.top), bounds.bottom - s.height);
      setCropBox(next);
      return;
    }

    if (ratio) {
      // Aspect-locked corner & edge handling
      if (drag.mode === 'se' || drag.mode === 'e' || drag.mode === 's') {
        const delta = drag.mode === 's' ? dy * ratio : dx;
        let w = Math.max(minSize, Math.min(s.width + delta, bounds.right - s.x));
        let h = w / ratio;
        if (s.y + h > bounds.bottom) {
          h = bounds.bottom - s.y;
          w = h * ratio;
        }
        if (w >= minSize && h >= minSize) {
          next.width = w;
          next.height = h;
        }
      } else if (drag.mode === 'sw' || drag.mode === 'w') {
        const right = s.x + s.width;
        const desiredX = Math.max(bounds.left, Math.min(s.x + dx, right - minSize));
        let w = right - desiredX;
        let h = w / ratio;
        if (s.y + h > bounds.bottom) {
          h = bounds.bottom - s.y;
          w = h * ratio;
        }
        if (w >= minSize && h >= minSize) {
          next.x = right - w;
          next.width = w;
          next.height = h;
        }
      } else if (drag.mode === 'ne' || drag.mode === 'n') {
        const bottom = s.y + s.height;
        const delta = drag.mode === 'n' ? -dy * ratio : dx;
        let w = Math.max(minSize, Math.min(s.width + delta, bounds.right - s.x));
        let h = w / ratio;
        if (bottom - h < bounds.top) {
          h = bottom - bounds.top;
          w = h * ratio;
        }
        if (w >= minSize && h >= minSize) {
          next.y = bottom - h;
          next.width = w;
          next.height = h;
        }
      } else if (drag.mode === 'nw') {
        const right = s.x + s.width;
        const bottom = s.y + s.height;
        const desiredX = Math.max(bounds.left, Math.min(s.x + dx, right - minSize));
        let w = right - desiredX;
        let h = w / ratio;
        if (bottom - h < bounds.top) {
          h = bottom - bounds.top;
          w = h * ratio;
        }
        if (w >= minSize && h >= minSize) {
          next.x = right - w;
          next.y = bottom - h;
          next.width = w;
          next.height = h;
        }
      }
      setCropBox(next);
      return;
    }

    // Free aspect resize
    if (drag.mode.includes('n')) {
      const bottom = s.y + s.height;
      const ny = Math.max(bounds.top, Math.min(s.y + dy, bottom - minSize));
      next.y = ny;
      next.height = bottom - ny;
    }
    if (drag.mode.includes('s')) {
      const nb = Math.min(bounds.bottom, Math.max(s.y + minSize, s.y + s.height + dy));
      next.height = nb - s.y;
    }
    if (drag.mode.includes('w')) {
      const right = s.x + s.width;
      const nx = Math.max(bounds.left, Math.min(s.x + dx, right - minSize));
      next.x = nx;
      next.width = right - nx;
    }
    if (drag.mode.includes('e')) {
      const nr = Math.min(bounds.right, Math.max(s.x + minSize, s.x + s.width + dx));
      next.width = nr - s.x;
    }

    setCropBox(next);
  };

  const endDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (dragStateRef.current.mode) {
      dragStateRef.current.mode = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
    }
  };

  const handleAspectSelect = (mode: CropAspectPreset) => {
    setAspectMode(mode);
    if (mode !== '1:1' && shapeMode === 'circle') {
      setShapeMode('rect');
    }
    resetCropBoxForBounds(clampBounds, mode);
  };

  const handleZoomChange = (nextZoom: number) => {
    const clamped = Math.max(1, Math.min(3, Number(nextZoom.toFixed(2))));
    setZoom(clamped);
    setPan((prev) => clampPanValue(prev, clamped));
  };

  const handleResetAll = () => {
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setAspectMode(defaultAspectRatio);
    setShapeMode(cropShape);
    const baseRect = getRenderedImageRect(stageSize, transformedDims, 1, { x: 0, y: 0 });
    const bounds = getClampBounds(baseRect, stageSize);
    resetCropBoxForBounds(bounds, defaultAspectRatio);
  };

  const handleLocalFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!isSupportedImageFile(file)) {
      setLoadError('请选择 PNG、JPG、WebP、GIF、AVIF 或 SVG 格式的图片文件。');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setSourceUrl(dataUrl);
    } catch {
      setLoadError('读取本地图片失败，请重试。');
    }
  };

  // Compute real pixel dimensions of current selection
  const naturalOutputDims = (() => {
    const srcCanvas = transformedCanvasRef.current;
    if (!srcCanvas || renderedImgRect.width <= 0) return { width: 0, height: 0 };
    const scaleX = srcCanvas.width / renderedImgRect.width;
    const scaleY = srcCanvas.height / renderedImgRect.height;
    return {
      width: Math.max(1, Math.round(cropBox.width * scaleX)),
      height: Math.max(1, Math.round(cropBox.height * scaleY)),
    };
  })();

  const handleConfirmCrop = async () => {
    const srcCanvas = transformedCanvasRef.current;
    if (!srcCanvas || renderedImgRect.width <= 0 || cropBox.width <= 0) return;
    setExporting(true);
    try {
      const scaleX = srcCanvas.width / renderedImgRect.width;
      const scaleY = srcCanvas.height / renderedImgRect.height;

      const rawSw = Math.min(srcCanvas.width, Math.max(1, cropBox.width * scaleX));
      const rawSh = Math.min(srcCanvas.height, Math.max(1, cropBox.height * scaleY));
      const sx = Math.max(0, Math.min(srcCanvas.width - rawSw, (cropBox.x - renderedImgRect.left) * scaleX));
      const sy = Math.max(0, Math.min(srcCanvas.height - rawSh, (cropBox.y - renderedImgRect.top) * scaleY));
      const sw = Math.max(1, Math.min(srcCanvas.width - sx, rawSw));
      const sh = Math.max(1, Math.min(srcCanvas.height - sy, rawSh));

      let outW = Math.round(sw);
      let outH = Math.round(sh);
      if (outW > maxOutputDim || outH > maxOutputDim) {
        const r = outW / outH;
        if (r >= 1) {
          outW = maxOutputDim;
          outH = Math.max(1, Math.round(maxOutputDim / r));
        } else {
          outH = maxOutputDim;
          outW = Math.max(1, Math.round(maxOutputDim * r));
        }
      }

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH;
      const ctx = outCanvas.getContext('2d');
      if (!ctx) return;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, outW, outH);

      const exported = exportCanvasBestFormat(outCanvas, {
        preferTransparent: true,
        maxBytes: 420 * 1024,
        initialQuality: 0.92,
      });
      onCropComplete(exported);
    } catch (err: any) {
      const msg = String(err?.message || err || '');
      if (/taint|security|cross-origin|cors/i.test(msg)) {
        setLoadError('该外部图床存在跨域像素保护，无法保存裁切结果。请点击下方「选择本地图片」替换上传。');
      } else {
        setLoadError('导出裁切图片失败，请重试或选择本地图片文件。');
      }
    } finally {
      setExporting(false);
    }
  };

  useOverlayBackHandler(true, onCancel, { closeOnEscape: true });

  // Keyboard shortcuts (Arrows to nudge crop box)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 2;
        setCropBox((prev) => {
          let nx = prev.x;
          let ny = prev.y;
          if (e.key === 'ArrowLeft') nx -= step;
          if (e.key === 'ArrowRight') nx += step;
          if (e.key === 'ArrowUp') ny -= step;
          if (e.key === 'ArrowDown') ny += step;
          return {
            ...prev,
            x: Math.min(Math.max(nx, clampBounds.left), clampBounds.right - prev.width),
            y: Math.min(Math.max(ny, clampBounds.top), clampBounds.bottom - prev.height),
          };
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clampBounds]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-zinc-950/75 backdrop-blur-sm p-0 sm:p-4"
      id="crop-avatar-modal"
      onClick={onCancel}
    >
      <motion.div
        initial={{ opacity: 0, y: 20, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 14, scale: 0.98 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-3xl max-w-3xl w-full border border-gray-100 shadow-2xl flex flex-col max-h-[94dvh] sm:max-h-[90dvh] overflow-hidden text-left pb-safe"
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-gray-100 flex items-center justify-between gap-3 shrink-0 bg-white">
          <div className="min-w-0">
            <h3 className="font-display font-bold text-gray-900 text-sm sm:text-base truncate">
              {title}
            </h3>
            <p className="text-[11px] text-gray-400 mt-0.5 truncate">
              拖拽框线与四角自由调整范围，支持缩放、旋转与镜像翻转
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <input
              ref={localFileRef}
              type="file"
              accept={IMAGE_ACCEPT_TYPES}
              onChange={handleLocalFilePick}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => localFileRef.current?.click()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-gray-200 hover:bg-gray-50 text-gray-600 text-[11px] font-semibold transition-colors cursor-pointer"
              title="更换本地图片"
            >
              <Upload className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">换图</span>
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="p-2 rounded-xl text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors cursor-pointer"
              aria-label="关闭剪裁"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>

        {/* Main Workspace: Responsive split layout */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 grid grid-cols-1 md:grid-cols-[1fr_230px] gap-4 sm:gap-6 items-start">
          {/* Left: Interactive Crop Stage */}
          <div className="space-y-3 min-w-0">
            <div
              ref={stageRef}
              onWheel={(e) => {
                if (loadingImage || loadError) return;
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.12 : -0.12;
                handleZoomChange(zoom + delta);
              }}
              onPointerDown={(e) => {
                if (zoom > 1 && !loadingImage && !loadError) {
                  beginDrag('pan', e);
                }
              }}
              onPointerMove={onPointerMoveHandler}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className={`relative w-full h-[40dvh] min-h-[240px] max-h-[420px] sm:h-[360px] rounded-2xl bg-zinc-950 border border-zinc-800 overflow-hidden select-none touch-none flex items-center justify-center ${
                zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''
              }`}
            >
              {loadingImage ? (
                <div className="flex flex-col items-center gap-2 text-zinc-400">
                  <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
                  <span className="text-xs font-medium">正在准备图片画布...</span>
                </div>
              ) : loadError ? (
                <div className="max-w-xs text-center p-5 space-y-3">
                  <AlertCircle className="h-8 w-8 text-amber-400 mx-auto" />
                  <p className="text-xs text-zinc-300 leading-relaxed">{loadError}</p>
                  <button
                    type="button"
                    onClick={() => localFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    选择本地图片
                  </button>
                </div>
              ) : (
                <>
                  {transformedPreviewUrl && (
                    <img
                      src={transformedPreviewUrl}
                      alt="待剪裁图片"
                      draggable={false}
                      style={{
                        position: 'absolute',
                        left: renderedImgRect.left,
                        top: renderedImgRect.top,
                        width: renderedImgRect.width,
                        height: renderedImgRect.height,
                      }}
                      className="pointer-events-none max-w-none select-none"
                    />
                  )}

                  {/* Scrim Overlay */}
                  {cropBox.width > 0 && (
                    <>
                      {shapeMode === 'circle' ? (
                        <div
                          className="absolute pointer-events-none rounded-full shadow-[0_0_0_9999px_rgba(9,9,11,0.62)]"
                          style={{
                            left: cropBox.x,
                            top: cropBox.y,
                            width: cropBox.width,
                            height: cropBox.height,
                          }}
                        />
                      ) : (
                        <div
                          className="absolute pointer-events-none shadow-[0_0_0_9999px_rgba(9,9,11,0.62)]"
                          style={{
                            left: cropBox.x,
                            top: cropBox.y,
                            width: cropBox.width,
                            height: cropBox.height,
                          }}
                        />
                      )}

                      {/* Crop Selection Frame */}
                      <div
                        style={{
                          position: 'absolute',
                          left: cropBox.x,
                          top: cropBox.y,
                          width: cropBox.width,
                          height: cropBox.height,
                        }}
                        onPointerDown={(e) => beginDrag('move', e)}
                        className={`z-20 cursor-move select-none border border-white/90 ${
                          shapeMode === 'circle' ? 'rounded-full' : ''
                        }`}
                      >
                        {/* Rule of thirds gridlines */}
                        {showGrid && shapeMode === 'rect' && (
                          <div className="absolute inset-0 pointer-events-none">
                            <div className="absolute top-1/3 left-0 right-0 h-px bg-white/25" />
                            <div className="absolute top-2/3 left-0 right-0 h-px bg-white/25" />
                            <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/25" />
                            <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/25" />
                          </div>
                        )}

                        {/* Corner Handles (44px touch targets with clean visual L-brackets) */}
                        <div
                          onPointerDown={(e) => beginDrag('nw', e)}
                          className="absolute -top-5 -left-5 w-10 h-10 flex items-center justify-center cursor-nw-resize z-30 touch-none"
                        >
                          <span className="w-3.5 h-3.5 border-t-[3px] border-l-[3px] border-white rounded-tl-xs drop-shadow" />
                        </div>
                        <div
                          onPointerDown={(e) => beginDrag('ne', e)}
                          className="absolute -top-5 -right-5 w-10 h-10 flex items-center justify-center cursor-ne-resize z-30 touch-none"
                        >
                          <span className="w-3.5 h-3.5 border-t-[3px] border-r-[3px] border-white rounded-tr-xs drop-shadow" />
                        </div>
                        <div
                          onPointerDown={(e) => beginDrag('sw', e)}
                          className="absolute -bottom-5 -left-5 w-10 h-10 flex items-center justify-center cursor-sw-resize z-30 touch-none"
                        >
                          <span className="w-3.5 h-3.5 border-b-[3px] border-l-[3px] border-white rounded-bl-xs drop-shadow" />
                        </div>
                        <div
                          onPointerDown={(e) => beginDrag('se', e)}
                          className="absolute -bottom-5 -right-5 w-10 h-10 flex items-center justify-center cursor-se-resize z-30 touch-none"
                        >
                          <span className="w-3.5 h-3.5 border-b-[3px] border-r-[3px] border-white rounded-br-xs drop-shadow" />
                        </div>

                        {/* Edge Bars (active in free mode for intuitive width/height drag) */}
                        {aspectMode === 'free' && (
                          <>
                            <div
                              onPointerDown={(e) => beginDrag('n', e)}
                              className="absolute -top-3 left-5 right-5 h-6 flex items-center justify-center cursor-n-resize z-20 touch-none"
                            >
                              <span className="w-6 h-1 rounded-full bg-white/85 shadow" />
                            </div>
                            <div
                              onPointerDown={(e) => beginDrag('s', e)}
                              className="absolute -bottom-3 left-5 right-5 h-6 flex items-center justify-center cursor-s-resize z-20 touch-none"
                            >
                              <span className="w-6 h-1 rounded-full bg-white/85 shadow" />
                            </div>
                            <div
                              onPointerDown={(e) => beginDrag('w', e)}
                              className="absolute top-5 bottom-5 -left-3 w-6 flex items-center justify-center cursor-w-resize z-20 touch-none"
                            >
                              <span className="h-6 w-1 rounded-full bg-white/85 shadow" />
                            </div>
                            <div
                              onPointerDown={(e) => beginDrag('e', e)}
                              className="absolute top-5 bottom-5 -right-3 w-6 flex items-center justify-center cursor-e-resize z-20 touch-none"
                            >
                              <span className="h-6 w-1 rounded-full bg-white/85 shadow" />
                            </div>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </>
              )}
            </div>

            {/* Quick Transform Toolbar below stage */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-gray-50 border border-gray-100 rounded-2xl px-3 py-2">
              {/* Rotation & Flip */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r - 90 + 360) % 360)}
                  className="p-2 rounded-xl hover:bg-white text-gray-600 hover:text-indigo-600 transition-colors cursor-pointer"
                  title="逆时针旋转 90°"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  className="p-2 rounded-xl hover:bg-white text-gray-600 hover:text-indigo-600 transition-colors cursor-pointer"
                  title="顺时针旋转 90°"
                >
                  <RotateCw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setFlipH((v) => !v)}
                  className={`p-2 rounded-xl transition-colors cursor-pointer ${
                    flipH ? 'bg-indigo-50 text-indigo-600' : 'hover:bg-white text-gray-600'
                  }`}
                  title="水平镜像"
                >
                  <FlipHorizontal2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setFlipV((v) => !v)}
                  className={`p-2 rounded-xl transition-colors cursor-pointer ${
                    flipV ? 'bg-indigo-50 text-indigo-600' : 'hover:bg-white text-gray-600'
                  }`}
                  title="垂直翻转"
                >
                  <FlipVertical2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowGrid((v) => !v)}
                  className={`p-2 rounded-xl transition-colors cursor-pointer ${
                    showGrid ? 'bg-indigo-50 text-indigo-600' : 'hover:bg-white text-gray-600'
                  }`}
                  title="切换三分构图线"
                >
                  <Grid3x3 className="h-4 w-4" />
                </button>
              </div>

              {/* Zoom Slider */}
              <div className="flex items-center gap-2 flex-1 min-w-[140px] max-w-[220px] justify-end">
                <button
                  type="button"
                  onClick={() => handleZoomChange(zoom - 0.15)}
                  className="p-1 text-gray-400 hover:text-gray-700 cursor-pointer"
                  title="缩小"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <input
                  type="range"
                  min={1}
                  max={3}
                  step={0.05}
                  value={zoom}
                  onChange={(e) => handleZoomChange(Number(e.target.value))}
                  className="w-full accent-indigo-600 cursor-pointer h-1.5"
                />
                <button
                  type="button"
                  onClick={() => handleZoomChange(zoom + 0.15)}
                  className="p-1 text-gray-400 hover:text-gray-700 cursor-pointer"
                  title="放大"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <span className="font-mono text-[11px] font-semibold text-gray-500 w-10 text-right shrink-0">
                  {Math.round(zoom * 100)}%
                </span>
              </div>
            </div>
          </div>

          {/* Right: Live Preview + Aspect Ratios */}
          <div className="space-y-4">
            {/* Compact Result Preview */}
            <div className="bg-gray-50/80 border border-gray-100 rounded-2xl p-3.5 flex md:flex-col items-center gap-3.5">
              <div className="w-20 h-16 md:w-28 md:h-20 flex items-center justify-center shrink-0">
                <canvas
                  ref={previewCanvasRef}
                  className={`max-w-full max-h-full border border-gray-200 bg-white shadow-xs object-contain ${
                    shapeMode === 'circle' ? 'rounded-full aspect-square object-cover' : 'rounded-xl'
                  }`}
                />
              </div>
              <div className="flex-1 min-w-0 md:text-center space-y-1">
                <div className="text-xs font-bold text-gray-800">裁切成品预览</div>
                <div className="font-mono text-[11px] text-indigo-600 font-semibold">
                  {naturalOutputDims.width > 0
                    ? `${naturalOutputDims.width} × ${naturalOutputDims.height} px`
                    : '计算中...'}
                </div>
                <div className="flex items-center md:justify-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setShapeMode('rect')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold border cursor-pointer transition-colors ${
                      shapeMode === 'rect'
                        ? 'bg-white border-indigo-200 text-indigo-700 shadow-3xs'
                        : 'border-transparent text-gray-500 hover:bg-white'
                    }`}
                  >
                    <Square className="h-3 w-3" />
                    矩形
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShapeMode('circle');
                      handleAspectSelect('1:1');
                    }}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold border cursor-pointer transition-colors ${
                      shapeMode === 'circle'
                        ? 'bg-white border-indigo-200 text-indigo-700 shadow-3xs'
                        : 'border-transparent text-gray-500 hover:bg-white'
                    }`}
                  >
                    <Circle className="h-3 w-3" />
                    圆形头像
                  </button>
                </div>
              </div>
            </div>

            {/* Aspect Ratio Presets */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-gray-700">画幅比例</span>
                <button
                  type="button"
                  onClick={handleResetAll}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-500 hover:text-indigo-600 transition-colors cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  还原全部
                </button>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-2 gap-1.5">
                {ASPECT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleAspectSelect(opt.value)}
                    className={`py-2 px-2.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                      aspectMode === opt.value
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                        : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-gray-100 bg-gray-50/50 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            className="px-5 py-2.5 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-600 hover:bg-gray-50 transition-colors cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            disabled={loadingImage || Boolean(loadError) || exporting}
            onClick={handleConfirmCrop}
            className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm shadow-indigo-600/15 transition-all cursor-pointer"
          >
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            <span>{exporting ? '正在生成...' : '确认剪裁并应用'}</span>
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
