import React, { useState, useEffect, useRef } from 'react';
import { ImageIcon, Loader2, X, ZoomIn, RotateCw } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { normalizeImageUrl } from '../utils/imageUtils';

interface ImageWrapperProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src: string;
  alt?: string;
  className?: string;
  width?: number;
  height?: number;
  quality?: number | 'auto';
  crop?: 'fill' | 'scale' | 'fit' | 'thumb';
  placeholderClassName?: string;
  enableLightbox?: boolean;
  isR18?: boolean;
  /**
   * Optional custom low-quality image placeholder (LQIP) data URI or thumbnail URL.
   * If not provided, an automatic tiny blurred LQIP will be derived.
   */
  lqip?: string;
}

/**
 * Checks if user has Save-Data header or slow cellular connection active
 */
export function isSaveDataEnabled(): boolean {
  if (typeof navigator !== 'undefined' && 'connection' in navigator) {
    const conn = (navigator as any).connection;
    if (conn) {
      if (conn.saveData === true) return true;
      if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g') return true;
    }
  }
  return false;
}

/**
 * Optimizes Cloudinary images by inserting dynamic next-gen formatting (AVIF/WebP),
 * lossless/high-fidelity compression (fl_lossy=0 or q_auto:best), and dimensional crop operations.
 */
function optimizeCloudinaryUrl(
  url: string,
  options: { width?: number; height?: number; quality?: number | 'auto'; crop?: string }
): string {
  if (!url || !url.includes('res.cloudinary.com')) return url;

  const { width, height, crop = 'fill' } = options;
  const parts = url.split('/upload/');
  
  if (parts.length === 2) {
    // f_auto prioritizes AVIF/WebP without downsampling color depths
    // q_auto:best guarantees zero perceptible artifacting while saving bytes
    const transforms: string[] = ['f_auto', 'q_auto:best'];

    if (width) {
      transforms.push(`w_${width}`);
    }

    if (height) {
      transforms.push(`h_${height}`);
    }

    if ((width || height) && crop) {
      transforms.push(`c_${crop}`);
    }

    const transformString = transforms.join(',');
    return `${parts[0]}/upload/${transformString}/${parts[1]}`;
  }

  return url;
}

/**
 * Generates an ultra-lightweight (LQIP) thumbnail URL (~300 bytes) for instant preview blur
 */
function getCloudinaryLQIPUrl(url: string): string {
  if (!url || !url.includes('res.cloudinary.com')) return '';
  const parts = url.split('/upload/');
  if (parts.length === 2) {
    return `${parts[0]}/upload/f_auto,q_10,w_40,e_blur:800/${parts[1]}`;
  }
  return '';
}

/**
 * Optimizes Unsplash images by modifying query string parameters
 * to dynamically serve WebP/AVIF format with high fidelity (q=90).
 */
function optimizeUnsplashUrl(
  url: string,
  options: { width?: number; height?: number; quality?: number | 'auto' }
): string {
  if (!url || !url.includes('images.unsplash.com')) return url;

  try {
    const parsedUrl = new URL(url);
    parsedUrl.searchParams.set('auto', 'format');

    if (options.width) {
      parsedUrl.searchParams.set('w', options.width.toString());
    }

    if (options.height) {
      parsedUrl.searchParams.set('h', options.height.toString());
    }

    // High fidelity default q=90 (guarantees crisp sharp images with zero blurriness)
    if (options.quality && typeof options.quality === 'number') {
      parsedUrl.searchParams.set('q', options.quality.toString());
    } else {
      parsedUrl.searchParams.set('q', '90');
    }

    if (options.width && options.height) {
      parsedUrl.searchParams.set('fit', 'crop');
    }

    return parsedUrl.toString();
  } catch (err) {
    return url;
  }
}

/**
 * Generates an ultra-lightweight Unsplash LQIP url
 */
function getUnsplashLQIPUrl(url: string): string {
  if (!url || !url.includes('images.unsplash.com')) return '';
  try {
    const parsedUrl = new URL(url);
    parsedUrl.searchParams.set('auto', 'format');
    parsedUrl.searchParams.set('w', '30');
    parsedUrl.searchParams.set('q', '10');
    parsedUrl.searchParams.set('blur', '10');
    return parsedUrl.toString();
  } catch {
    return '';
  }
}

/**
 * Generically parses image sources and applies adaptive high-fidelity transformations.
 */
export function getOptimizedImageUrl(
  src: string,
  options: { width?: number; height?: number; quality?: number | 'auto'; crop?: 'fill' | 'scale' | 'fit' | 'thumb' }
): string {
  if (!src) return '';
  if (src.includes('res.cloudinary.com')) {
    return optimizeCloudinaryUrl(src, options);
  }
  if (src.includes('images.unsplash.com')) {
    return optimizeUnsplashUrl(src, options);
  }
  return src;
}

/**
 * Generates an appropriate LQIP source url for progressive blur-up loading
 */
export function getLQIPUrl(src: string): string {
  if (!src) return '';
  if (src.includes('res.cloudinary.com')) {
    return getCloudinaryLQIPUrl(src);
  }
  if (src.includes('images.unsplash.com')) {
    return getUnsplashLQIPUrl(src);
  }
  return '';
}

export default function ImageWrapper({
  src,
  alt = 'Image',
  className = '',
  width,
  height,
  quality = 'auto',
  crop = 'fill',
  placeholderClassName = '',
  enableLightbox = true,
  isR18 = false,
  lqip,
  style,
  ...rest
}: ImageWrapperProps) {
  const [isInView, setIsInView] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [useRawFallback, setUseRawFallback] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const safeSrc = normalizeImageUrl(src);
  // Apply optimizations & LQIP calculation
  const optimizedSrc = useRawFallback ? safeSrc : getOptimizedImageUrl(safeSrc, { width, height, quality, crop });
  const lqipSrc = useRawFallback ? '' : (lqip || getLQIPUrl(safeSrc));

  useEffect(() => {
    setHasError(false);
    setIsLoaded(false);
    setUseRawFallback(false);
  }, [src]);

  useEffect(() => {
    // If IntersectionObserver is not available, immediately load image
    if (typeof window === 'undefined' || !('IntersectionObserver' in window)) {
      setIsInView(true);
      return;
    }

    // Save-data mode check: In data-saver or slow 2G mode, do not prefetch far off-screen images (0px margin)
    // In normal high-speed mode, prefetch 120px in advance
    const isSaveData = isSaveDataEnabled();
    const rootMargin = isSaveData ? '0px' : '120px';

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setIsInView(true);
            observer.disconnect();
          }
        });
      },
      {
        rootMargin,
        threshold: 0.01,
      }
    );

    if (containerRef.current) {
      observer.observe(containerRef.current);
    }

    return () => {
      observer.disconnect();
    };
  }, [src]);

  // Lock scroll when lightbox expanded
  useEffect(() => {
    if (isExpanded) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setIsExpanded(false);
        }
      };
      const handleNativeBack = (e: Event) => {
        e.preventDefault();
        setIsExpanded(false);
      };
      window.addEventListener('keydown', handleKeyDown);
      window.addEventListener('yuhengge:back-button', handleNativeBack);

      return () => {
        document.body.style.overflow = originalOverflow;
        window.removeEventListener('keydown', handleKeyDown);
        window.removeEventListener('yuhengge:back-button', handleNativeBack);
      };
    }
  }, [isExpanded]);

  const handleImageLoad = () => {
    setIsLoaded(true);
  };

  const handleImageError = () => {
    if (!useRawFallback && optimizedSrc !== safeSrc && safeSrc) {
      setUseRawFallback(true);
      return;
    }
    setHasError(true);
  };

  return (
    <>
      <div
        ref={containerRef}
        onClick={() => enableLightbox && isLoaded && !hasError && setIsExpanded(true)}
        className={`relative overflow-hidden bg-gray-50/50 ${placeholderClassName} ${
          enableLightbox && isLoaded && !hasError ? 'cursor-zoom-in group' : ''
        }`}
        style={{
          width: width ? `${width}px` : undefined,
          height: height ? `${height}px` : undefined,
          ...style
        }}
        id="optimized-image-wrapper"
      >
        {/* Progressive LQIP micro-blur placeholder */}
        {lqipSrc && !isLoaded && !hasError && (
          <img
            src={lqipSrc}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover filter blur-lg scale-110 opacity-70 transition-opacity duration-300"
          />
        )}

        {/* Shimmer spinner when loading without LQIP */}
        {!lqipSrc && !isLoaded && !hasError && (
          <div className="absolute inset-0 flex items-center justify-center bg-gray-50/60 backdrop-blur-2xs animate-pulse">
            <Loader2 className="h-5 w-5 text-indigo-300 animate-spin shrink-0" />
          </div>
        )}

        {/* Broken image error state */}
        {hasError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-zinc-100 text-zinc-500 p-2 text-center select-none gap-1">
            <ImageIcon className="h-5 w-5 opacity-60 shrink-0" />
            <span className="text-[10px] font-medium opacity-80 leading-snug">
              {typeof navigator !== 'undefined' && !navigator.onLine && /^https?:\/\//i.test(safeSrc)
                ? '离线状态下未缓存的外链图片暂无法加载'
                : '图片暂无法加载'}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setHasError(false);
                setUseRawFallback(true);
              }}
              className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
            >
              <RotateCw className="h-2.5 w-2.5" />
              重试
            </button>
          </div>
        )}

        {/* Actual High-Fidelity Responsive Image with zero-loss progressive fade-in */}
        {isInView && !hasError && safeSrc && (
          <img
            src={optimizedSrc}
            alt={alt}
            onLoad={handleImageLoad}
            onError={handleImageError}
            decoding="async"
            loading="lazy"
            className={`transition-opacity duration-300 ${
              isLoaded ? 'opacity-100' : 'opacity-0'
            } ${className}`}
            referrerPolicy="no-referrer"
            {...rest}
          />
        )}

        {/* Dynamic Zoom Badge on Hover */}
        {enableLightbox && isLoaded && !hasError && (
          <div className="absolute bottom-2 right-2 p-1.5 rounded-lg bg-black/60 backdrop-blur-xs text-white opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none shadow-sm">
            <ZoomIn className="h-3.5 w-3.5" />
          </div>
        )}
      </div>

      {/* Lightbox Portal Overlay */}
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/95 backdrop-blur-md p-4 sm:p-8 select-none"
            onClick={() => setIsExpanded(false)}
          >
            <div className="absolute top-4 right-4 flex items-center gap-3">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsExpanded(false);
                }}
                className="p-2 sm:p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white transition-all shadow-md focus:outline-none cursor-pointer"
                title="关闭预览"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <motion.div
              initial={{ scale: 0.95, y: 10 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 10 }}
              transition={{ type: 'spring', damping: 25, stiffness: 220 }}
              className="relative max-w-5xl max-h-[85dvh] flex items-center justify-center"
              onClick={(e) => e.stopPropagation()}
            >
              <img
                src={safeSrc} // Show uncompressed original source in lightbox
                alt={alt}
                className="max-w-full max-h-[85dvh] object-contain rounded-xl shadow-2xl border border-white/5"
                referrerPolicy="no-referrer"
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
