import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Download, Copy, Check, Sparkles, Image as ImageIcon, Type, HelpCircle, ShieldAlert, Key } from 'lucide-react';
import { buildPostShareUrl } from '../utils/apiClient';
import { detectPlatformEnvironment } from '../utils/platform';
import { showAppToast } from '../utils/toast';
import { copyTextToClipboard } from '../utils/clipboard';

interface ShareCardModalProps {
  isOpen: boolean;
  onClose: () => void;
  post: {
    title: string;
    content: string;
    authorName: string;
    createdAt: string;
    shortId?: string;
    isR18?: boolean;
    coverImage?: string;
    images?: string[];
  };
}

type CardTheme = 'obsidian' | 'editorial' | 'emerald';

export default function ShareCardModal({ isOpen, onClose, post }: ShareCardModalProps) {
  const [quote, setQuote] = useState('');
  const [selectedTheme, setSelectedTheme] = useState<CardTheme>('obsidian');
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Extract a default quote from the article body on load
  useEffect(() => {
    if (post.content) {
      // Strip markdown headers, bold/italic symbols, etc. to get clean text
      const cleanText = post.content
        .replace(/[#*`_~]/g, '') // remove markdown syntax
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // convert markdown links to text
        .trim();
      
      // Get the first couple of sentences or first 80 chars
      const sentences = cleanText.split(/[。！？!?]/).filter(Boolean);
      let defaultQuote = '';
      if (sentences.length > 0) {
        defaultQuote = sentences[0].substring(0, 90) + '。';
      } else {
        defaultQuote = cleanText.substring(0, 90) + '...';
      }
      setQuote(defaultQuote);
    }
  }, [post]);

  // Handle re-drawing the canvas whenever quote or theme changes
  useEffect(() => {
    if (!isOpen) return;

    // Small delay to ensure canvas DOM is ready
    const timer = setTimeout(() => {
      drawCanvas();
    }, 100);

    return () => clearTimeout(timer);
  }, [isOpen, quote, selectedTheme]);

  const drawCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Set canvas dimensions (600x820 is perfect for social feeds)
    canvas.width = 600;
    canvas.height = 820;

    // --- Draw Theme Background ---
    if (selectedTheme === 'obsidian') {
      // Linear gradient: slate-900 to indigo-950
      const gradient = ctx.createLinearGradient(0, 0, 0, 820);
      gradient.addColorStop(0, '#0f172a');
      gradient.addColorStop(1, '#1e1b4b');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 600, 820);

      // Add a subtle radial glow in the middle
      const glow = ctx.createRadialGradient(300, 410, 50, 300, 410, 400);
      glow.addColorStop(0, 'rgba(99, 102, 241, 0.15)');
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, 600, 820);

      // Card border stroke
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 16;
      ctx.strokeRect(8, 8, 584, 804);
    } else if (selectedTheme === 'editorial') {
      // Classic warm cream paper editorial theme
      ctx.fillStyle = '#faf6f0';
      ctx.fillRect(0, 0, 600, 820);

      // Card border stroke
      ctx.strokeStyle = '#e4dacf';
      ctx.lineWidth = 16;
      ctx.strokeRect(8, 8, 584, 804);

      // Thin inner decorative border
      ctx.strokeStyle = '#d4c5b3';
      ctx.lineWidth = 1;
      ctx.strokeRect(28, 28, 544, 764);
    } else if (selectedTheme === 'emerald') {
      // Lush emerald gradient
      const gradient = ctx.createLinearGradient(0, 0, 600, 820);
      gradient.addColorStop(0, '#064e3b');
      gradient.addColorStop(1, '#022c22');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 600, 820);

      // Add emerald glow
      const glow = ctx.createRadialGradient(300, 200, 10, 300, 200, 350);
      glow.addColorStop(0, 'rgba(52, 211, 153, 0.12)');
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, 600, 820);

      // Card border stroke
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.lineWidth = 16;
      ctx.strokeRect(8, 8, 584, 804);
    }

    // --- Header Section ---
    // Draw branding "秘 • 私密阅读"
    const isDark = selectedTheme !== 'editorial';
    const accentColor = selectedTheme === 'obsidian' 
      ? '#818cf8' // Indigo-400
      : selectedTheme === 'emerald' 
        ? '#34d399' // Emerald-400
        : '#b45309'; // Amber-700

    // Draw solid rounded logo icon
    ctx.fillStyle = accentColor;
    drawRoundedRect(ctx, 45, 55, 36, 36, 10);
    ctx.fill();

    // Draw icon text "秘"
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 18px "Inter", "PingFang SC", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('秘', 45 + 18, 55 + 18);

    // Draw Header titles
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = isDark ? '#ffffff' : '#1e293b';
    ctx.font = 'bold 16px "Inter", "PingFang SC", system-ui, sans-serif';
    ctx.fillText('欲衡阁专栏', 96, 54);

    ctx.fillStyle = isDark ? '#64748b' : '#64748b';
    ctx.font = 'bold 10px "JetBrains Mono", monospace';
    ctx.fillText('EXCLUSIVE PREMIUM COLUMN', 96, 76);

    // Draw ShortId Pill on Top Right of Card
    if (post.shortId) {
      const shortIdText = `#${post.shortId}`;
      ctx.font = 'bold 11px "JetBrains Mono", monospace';
      const badgeW = ctx.measureText(shortIdText).width + 16;
      ctx.fillStyle = isDark ? 'rgba(255, 255, 255, 0.08)' : '#e2e8f0';
      drawRoundedRect(ctx, 555 - badgeW, 58, badgeW, 24, 6);
      ctx.fill();

      ctx.fillStyle = accentColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(shortIdText, 555 - badgeW / 2, 70);
    }

    // --- Decorative Divider ---
    ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.1)' : '#e2e8f0';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(45, 115);
    ctx.lineTo(555, 115);
    ctx.stroke();

    // --- R-18 Warning Banner if applicable ---
    let titleY = 150;
    if (post.isR18) {
      ctx.fillStyle = 'rgba(225, 29, 72, 0.15)'; // Rose-500 tint
      drawRoundedRect(ctx, 45, 130, 510, 32, 8);
      ctx.fill();

      ctx.strokeStyle = 'rgba(225, 29, 72, 0.4)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = '#f43f5e';
      ctx.font = 'bold 11px "Inter", "PingFang SC", system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('🔞 R-18 内容保护模式：已屏蔽图片与敏感插画，仅导出文字金句', 60, 146);

      titleY = 185;
    }

    // --- Article Title Section ---
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = isDark ? '#ffffff' : '#111827';
    ctx.font = 'bold 28px "Inter", "PingFang SC", system-ui, sans-serif';
    
    // Draw wrapped article title
    const titleMaxW = 510;
    const titleLineHeight = 38;
    const nextYAfterTitle = wrapText(ctx, post.title, 45, titleY, titleMaxW, titleLineHeight);

    // --- Author and Date info ---
    ctx.fillStyle = isDark ? '#94a3b8' : '#4b5563';
    ctx.font = '13px "Inter", "PingFang SC", system-ui, sans-serif';
    ctx.fillText(`作者：${post.authorName}`, 45, nextYAfterTitle + 12);
    
    const formattedDate = new Date(post.createdAt).toLocaleDateString('zh-CN', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
    ctx.fillStyle = isDark ? '#64748b' : '#9ca3af';
    ctx.fillText(formattedDate, 45, nextYAfterTitle + 32);

    // --- Quote Section ---
    const quoteBoxY = nextYAfterTitle + 70;
    
    // Draw premium quote double quotes accent
    ctx.fillStyle = selectedTheme === 'obsidian' 
      ? 'rgba(129, 140, 248, 0.15)' 
      : selectedTheme === 'emerald'
        ? 'rgba(52, 211, 153, 0.12)'
        : 'rgba(180, 83, 9, 0.08)';
    
    ctx.font = 'italic 100px Georgia, serif';
    ctx.fillText('“', 40, quoteBoxY - 20);

    // Draw Quote Body
    ctx.fillStyle = isDark ? '#e2e8f0' : '#1f2937';
    ctx.font = 'italic 18px "Inter", "PingFang SC", system-ui, sans-serif';
    
    const quoteMaxW = 490;
    const quoteLineHeight = 28;
    const quoteTextStartOffset = quoteBoxY + 30;
    
    wrapText(ctx, quote || '点击右侧输入，自订分享金句...', 55, quoteTextStartOffset, quoteMaxW, quoteLineHeight);

    // --- Footer Card QR/Link Area ---
    const footerY = 705;

    // Top border of footer
    ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.08)' : '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(45, footerY - 15);
    ctx.lineTo(555, footerY - 15);
    ctx.stroke();

    // Draw platform description text
    ctx.fillStyle = isDark ? '#ffffff' : '#1e293b';
    ctx.font = 'bold 12px "Inter", "PingFang SC", system-ui, sans-serif';
    ctx.fillText('加入「欲衡阁」获得高阶阅读权', 45, footerY);

    const shareUrl = buildPostShareUrl(post.authorName, post.shortId);
    ctx.fillStyle = isDark ? '#64748b' : '#64748b';
    ctx.font = '9px "JetBrains Mono", monospace';
    
    // Draw link label
    ctx.fillText(`短码直达 [${post.shortId || '6位短码'}] 或扫码阅读完整博文：`, 45, footerY + 22);
    ctx.fillStyle = accentColor;
    ctx.font = 'bold 10px "JetBrains Mono", monospace';
    ctx.fillText(shareUrl.substring(0, 58) + (shareUrl.length > 58 ? '...' : ''), 45, footerY + 38);

    // Draw a high-craft Mock QR Code in the corner
    const qrSize = 65;
    const qrX = 490;
    const qrY = footerY - 5;
    drawMockQRCode(ctx, qrX, qrY, qrSize);

    // Export to base64 image URL for mobile image preservation
    try {
      const dataUrl = canvas.toDataURL('image/png');
      setPreviewUrl(dataUrl);
    } catch (e) {
      console.error('Failed to export canvas as base64', e);
    }
  };

  const drawMockQRCode = (ctx: CanvasRenderingContext2D, x: number, y: number, size: number) => {
    // Background card white wrapper
    ctx.fillStyle = '#ffffff';
    drawRoundedRect(ctx, x - 4, y - 4, size + 8, size + 8, 8);
    ctx.fill();

    ctx.fillStyle = '#0f172a'; // Slate-900 QR pixels
    const finderSize = 18;

    // Top-left finder pattern
    ctx.fillRect(x, y, finderSize, finderSize);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x + 2, y + 2, finderSize - 4, finderSize - 4);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + 4, y + 4, finderSize - 8, finderSize - 8);

    // Top-right finder pattern
    ctx.fillRect(x + size - finderSize, y, finderSize, finderSize);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x + size - finderSize + 2, y + 2, finderSize - 4, finderSize - 4);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + size - finderSize + 4, y + 4, finderSize - 8, finderSize - 8);

    // Bottom-left finder pattern
    ctx.fillRect(x, y + size - finderSize, finderSize, finderSize);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x + 2, y + size - finderSize + 2, finderSize - 4, finderSize - 4);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + 4, y + size - finderSize + 4, finderSize - 8, finderSize - 8);

    // Bottom-right inner small alignment block
    ctx.fillRect(x + size - 12, y + size - 12, 6, 6);

    // Pseudo-random deterministic noise pixels to simulate real QR Code
    const dotSize = 3;
    const dotsCount = Math.floor(size / dotSize);
    ctx.fillStyle = '#0f172a';
    
    for (let i = 0; i < dotsCount; i++) {
      for (let j = 0; j < dotsCount; j++) {
        const pixelX = x + i * dotSize;
        const pixelY = y + j * dotSize;

        // Skip overlaps with finder patterns
        const inTopLeft = i < 7 && j < 7;
        const inTopRight = i > dotsCount - 8 && j < 7;
        const inBottomLeft = i < 7 && j > dotsCount - 8;
        const inAlignment = i > dotsCount - 5 && j > dotsCount - 5;

        if (!inTopLeft && !inTopRight && !inBottomLeft && !inAlignment) {
          // Semi-random seed based on coordinates
          const seed = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
          const randomVal = seed - Math.floor(seed);
          if (randomVal > 0.48) {
            ctx.fillRect(pixelX, pixelY, dotSize, dotSize);
          }
        }
      }
    }
  };

  const drawRoundedRect = (ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) => {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  };

  // Chinese/English wrapping function that respects lines
  const wrapText = (
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    lineHeight: number
  ): number => {
    let currentY = y;
    
    // Split by character to correctly wrap Chinese and English mixed text
    let line = '';
    
    for (let n = 0; n < text.length; n++) {
      const char = text[n];
      
      // Handle explicit newlines inside input quotes
      if (char === '\n') {
        ctx.fillText(line, x, currentY);
        line = '';
        currentY += lineHeight;
        continue;
      }

      const testLine = line + char;
      const metrics = ctx.measureText(testLine);
      const testWidth = metrics.width;
      
      if (testWidth > maxWidth && n > 0) {
        ctx.fillText(line, x, currentY);
        line = char;
        currentY += lineHeight;
      } else {
        line = testLine;
      }
    }
    ctx.fillText(line, x, currentY);
    return currentY + lineHeight;
  };

  const dataUrlToBlob = (dataUrl: string): Blob => {
    const [header, base64] = dataUrl.split(',');
    const mimeMatch = header.match(/data:([^;]+);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/png';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  };

  const handleDownload = async () => {
    if (!previewUrl) return;
    const filename = `${(post.title || 'post').replace(/[\/\\?%*:|"<>]/g, '_')}_分享卡片.png`;
    const env = detectPlatformEnvironment();

    try {
      const blob = dataUrlToBlob(previewUrl);

      if (env.isNativeApp) {
        const file = new File([blob], filename, { type: 'image/png' });
        if (
          typeof navigator !== 'undefined' &&
          typeof navigator.share === 'function' &&
          navigator.canShare?.({ files: [file] })
        ) {
          await navigator.share({
            files: [file],
            title: post.title,
            text: `${post.title} - 欲衡阁分享卡片`,
          });
          return;
        }
        showAppToast('已生成分享卡片，请长按左侧预览图片保存或系统截屏保存。', 'info');
        return;
      }

      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.download = filename;
      link.href = blobUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      showAppToast('保存图片失败，请长按预览图片或右键另存为。', 'warning');
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handleNativeBack = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('yuhengge:back-button', handleNativeBack);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('yuhengge:back-button', handleNativeBack);
    };
  }, [isOpen, onClose]);

  const handleCopyLink = async () => {
    const shareUrl = buildPostShareUrl(post.authorName, post.shortId);
    const copied = await copyTextToClipboard(shareUrl);
    if (copied) {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } else {
      showAppToast('复制分享链接失败，请手动长按或复制浏览器地址栏。', 'warning');
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md" id="share-card-modal">
          {/* Backdrop Click */}
          <div className="fixed inset-0 cursor-default" onClick={onClose} />

          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 15 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 15 }}
            transition={{ type: 'spring', damping: 20, stiffness: 250 }}
            className="bg-zinc-900 border border-zinc-800 text-zinc-100 rounded-3xl w-full max-w-4xl p-4 sm:p-6 shadow-2xl relative z-10 flex flex-col md:flex-row gap-6 max-w-[calc(100vw-2rem)] max-h-[85dvh] overflow-y-auto"
          >
            {/* Close Button */}
            <button
              onClick={onClose}
              className="absolute top-4 right-4 p-2 bg-zinc-800 hover:bg-zinc-750 text-zinc-400 hover:text-zinc-250 rounded-full transition-all cursor-pointer z-20 shadow-xs"
              title="关闭分享"
            >
              <X className="h-4.5 w-4.5" />
            </button>

            {/* Hidden Canvas used for drawing */}
            <canvas ref={canvasRef} className="hidden" />

            {/* Left: Card Preview */}
            <div className="flex-1 flex flex-col items-center justify-center space-y-4">
              <span className="text-xs font-bold text-zinc-400 tracking-wider flex items-center gap-1.5 self-start">
                <Sparkles className="h-4 w-4 text-indigo-400 animate-pulse" />
                <span>实时生成卡片预览</span>
              </span>

              {previewUrl ? (
                <div className="relative group rounded-2xl overflow-hidden border border-zinc-800 bg-zinc-950/40 p-1 shadow-inner max-w-sm w-full aspect-[600/820]">
                  <img
                    src={previewUrl}
                    alt="Share Card Preview"
                    className="w-full h-auto object-contain rounded-xl shadow-md cursor-zoom-in"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-3 text-center opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                    <span className="text-[10px] text-zinc-300 font-medium">💡 电脑可直接保存，手机可长按图片保存</span>
                  </div>
                </div>
              ) : (
                <div className="w-full max-w-sm aspect-[600/820] bg-zinc-950/40 rounded-2xl border border-zinc-800 flex flex-col items-center justify-center text-center p-6 space-y-3">
                  <div className="h-10 w-10 bg-zinc-900 rounded-xl flex items-center justify-center animate-spin text-indigo-500">
                    <ImageIcon className="h-5 w-5" />
                  </div>
                  <p className="text-xs font-medium text-zinc-500">正在绘制高分辨率分享卡片...</p>
                </div>
              )}
            </div>

            {/* Right: Customization Controls */}
            <div className="w-full md:w-[380px] flex flex-col justify-between text-left space-y-5">
              <div className="space-y-5">
                <div>
                  <h3 className="text-lg font-bold text-zinc-50 font-display flex items-center gap-2">
                    <ImageIcon className="h-5 w-5 text-indigo-400" />
                    <span>生成精致分享卡片</span>
                  </h3>
                  <p className="text-[11px] text-zinc-500 mt-1 leading-relaxed">
                    将此篇精彩博文渲染为高颜值的社交分享图片，带上文章标题、金句以及阅读专属链接。
                  </p>
                </div>

                {/* 6-Digit ShortId & R18 Protection Info */}
                <div className="bg-zinc-950/60 p-3 rounded-xl border border-zinc-800 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-zinc-400 flex items-center gap-1.5">
                      <Key className="h-3.5 w-3.5 text-indigo-400" />
                      <span>专属 6 位数字短码</span>
                    </span>
                    <span className="font-mono font-bold text-indigo-400 bg-indigo-950/80 px-2 py-0.5 rounded border border-indigo-800/60">
                      {post.shortId ? `#${post.shortId}` : '系统生成中'}
                    </span>
                  </div>
                  {post.isR18 ? (
                    <div className="flex items-center gap-1.5 text-[11px] text-rose-400 bg-rose-950/40 p-2 rounded-lg border border-rose-900/40 font-medium">
                      <ShieldAlert className="h-4 w-4 shrink-0" />
                      <span>R-18 安全防护：图片已自动隐藏，仅以优雅金句卡片呈现。</span>
                    </div>
                  ) : (
                    <p className="text-[10px] text-zinc-500">
                      读者可在主页搜索栏直接输入 6 位短码直达此文。
                    </p>
                  )}
                </div>

                {/* Theme Selector */}
                <div className="space-y-2">
                  <label className="text-[11px] font-extrabold text-zinc-400 uppercase tracking-wider flex items-center gap-1">
                    <span>1. 选择卡片视觉风格</span>
                  </label>
                  <div className="grid grid-cols-3 gap-2.5">
                    {[
                      { id: 'obsidian', label: '黑曜暗夜', desc: '高级/宇宙/静谧', bg: 'bg-slate-900 border-slate-800 text-white' },
                      { id: 'editorial', label: '典雅纸卷', desc: '温暖/人文/墨香', bg: 'bg-[#faf6f0] border-amber-200 text-amber-900' },
                      { id: 'emerald', label: '翡翠丛林', desc: '深邃/诗意/生机', bg: 'bg-emerald-950 border-emerald-900 text-emerald-100' }
                    ].map((theme) => (
                      <button
                        key={theme.id}
                        type="button"
                        onClick={() => setSelectedTheme(theme.id as CardTheme)}
                        className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer relative flex flex-col justify-between h-16 ${theme.bg} ${
                          selectedTheme === theme.id 
                            ? 'ring-2 ring-indigo-500 border-transparent scale-[1.03]' 
                            : 'opacity-70 hover:opacity-100'
                        }`}
                      >
                        <span className="text-[11px] font-bold block">{theme.label}</span>
                        <span className="text-[8px] opacity-60 block leading-none">{theme.desc}</span>
                        {selectedTheme === theme.id && (
                          <span className="absolute -top-1 -right-1 h-4.5 w-4.5 bg-indigo-500 text-white rounded-full flex items-center justify-center text-[8px] font-bold border border-zinc-900">
                            ✓
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Quote Textarea */}
                <div className="space-y-2">
                  <label className="text-[11px] font-extrabold text-zinc-400 uppercase tracking-wider flex items-center justify-between">
                    <span className="flex items-center gap-1">
                      <Type className="h-3.5 w-3.5 text-indigo-400" />
                      <span>2. 自定义分享引言/金句</span>
                    </span>
                    <span className="text-[10px] text-zinc-500 font-semibold">{quote.length}/100</span>
                  </label>
                  <textarea
                    rows={4}
                    maxLength={100}
                    value={quote}
                    onChange={(e) => setQuote(e.target.value)}
                    placeholder="输入或自订您希望展示在卡片上的精彩一笔（支持换行）..."
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-xl p-3 text-xs text-zinc-200 placeholder-zinc-650 focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 outline-none resize-none leading-relaxed transition-all"
                  />
                  <p className="text-[9px] text-zinc-550 leading-normal">
                    💡 提示：适当的文字留白可以让图片更具高级感，建议控制在 2-4 行内。
                  </p>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="space-y-2 pt-4 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={handleDownload}
                  disabled={!previewUrl}
                  className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-xl text-xs transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-indigo-600/10 active:scale-98 disabled:opacity-50"
                >
                  <Download className="h-4 w-4" />
                  <span>下载高画质分享图片</span>
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="py-2 px-3 bg-zinc-800 hover:bg-zinc-750 text-zinc-200 font-bold rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer border border-zinc-750/60 active:scale-98"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        <span className="text-emerald-400">已拷贝</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-zinc-400" />
                        <span>复制阅读地址</span>
                      </>
                    )}
                  </button>
                  
                  <button
                    type="button"
                    onClick={onClose}
                    className="py-2 px-3 bg-zinc-950 hover:bg-zinc-900 text-zinc-400 hover:text-zinc-300 font-bold rounded-xl text-xs transition-all flex items-center justify-center cursor-pointer border border-zinc-850"
                  >
                    取消并返回
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
