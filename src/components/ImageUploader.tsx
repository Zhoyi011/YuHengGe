import React, { useState, useRef } from 'react';
import { Upload, Loader2, AlertCircle, Link2, Check } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import ImageCropper, { CropAspectPreset } from './ImageCropper';
import { safeLocalStorage } from '../utils/safeStorage';
import {
  IMAGE_ACCEPT_TYPES,
  isSupportedImageFile,
  normalizeImageUrl,
  processImageFileForWeb,
  readFileAsDataUrl,
} from '../utils/imageUtils';

interface ImageUploaderProps {
  onUploadSuccess: (url: string) => void;
  label?: string;
  className?: string;
  enableCrop?: boolean;
  multiple?: boolean;
  defaultAspectRatio?: CropAspectPreset;
  cropShape?: 'rect' | 'circle';
  maxOutputDim?: number;
  allowUrlInput?: boolean;
}

export default function ImageUploader({
  onUploadSuccess,
  label = '上传图片',
  className = '',
  enableCrop = true,
  multiple = false,
  defaultAspectRatio = 'free',
  cropShape = 'rect',
  maxOutputDim = 1200,
  allowUrlInput = false,
}: ImageUploaderProps) {
  const [activeUploads, setActiveUploads] = useState(0);
  const loading = activeUploads > 0;
  const [error, setError] = useState<string | null>(null);
  const [base64ToCrop, setBase64ToCrop] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [externalUrl, setExternalUrl] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const getCloudinaryConfig = () => {
    const cloudName = safeLocalStorage.getItem('CLOUDINARY_CLOUD_NAME') || '';
    const uploadPreset = safeLocalStorage.getItem('CLOUDINARY_UPLOAD_PRESET') || '';
    return { cloudName, uploadPreset };
  };

  const dataURLtoFile = (dataurl: string, filename: string): File => {
    const arr = dataurl.split(',');
    const mimeMatch = arr[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/webp';
    const bstr = atob(arr[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) {
      u8arr[n] = bstr.charCodeAt(n);
    }
    return new File([u8arr], filename, { type: mime });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    processSelectedFiles(files);
    e.target.value = '';
  };

  const processSelectedFiles = async (files: FileList | File[]) => {
    setError(null);
    const fileArray = Array.from(files);

    const validFiles = fileArray.filter((file) => {
      if (!isSupportedImageFile(file)) {
        setError('仅支持 PNG、JPG、WebP、GIF、AVIF、BMP、SVG 等图片格式');
        return false;
      }
      if (file.size > 15 * 1024 * 1024) {
        setError('单张图片请勿超过 15MB，过大文件已自动跳过');
        return false;
      }
      return true;
    });

    if (validFiles.length === 0) return;

    if (enableCrop && validFiles.length === 1) {
      try {
        const raw = await readFileAsDataUrl(validFiles[0]);
        setBase64ToCrop(raw);
      } catch (err: any) {
        setError(err?.message || '读取本地图片失败');
      }
      return;
    }

    for (const file of validFiles) {
      await uploadFile(file);
    }
  };

  const uploadNormalizedDataOrFile = async (file: File) => {
    const { cloudName, uploadPreset } = getCloudinaryConfig();

    if (cloudName && uploadPreset) {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('upload_preset', uploadPreset);

      const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error?.message || '图床上传失败');
      }

      const data = await response.json();
      if (data.secure_url) {
        onUploadSuccess(data.secure_url);
        return;
      }
      throw new Error('图床未返回图片链接');
    }

    const processed = await processImageFileForWeb(file, {
      maxDimension: maxOutputDim,
      maxBytes: 400 * 1024,
      quality: 0.88,
    });
    onUploadSuccess(processed.dataUrl);
  };

  const uploadFile = async (file: File) => {
    setActiveUploads((prev) => prev + 1);
    setError(null);

    try {
      await uploadNormalizedDataOrFile(file);
    } catch (err: any) {
      // Fallback to local normalized base64 if Cloudinary failed
      try {
        const processed = await processImageFileForWeb(file, {
          maxDimension: maxOutputDim,
          maxBytes: 400 * 1024,
          quality: 0.86,
        });
        onUploadSuccess(processed.dataUrl);
      } catch (fallbackErr: any) {
        setError(fallbackErr?.message || err?.message || '图片处理失败');
      }
    } finally {
      setActiveUploads((prev) => Math.max(0, prev - 1));
    }
  };

  const handleCropComplete = async (croppedBase64: string) => {
    setBase64ToCrop(null);
    const { cloudName, uploadPreset } = getCloudinaryConfig();
    if (cloudName && uploadPreset) {
      setActiveUploads((prev) => prev + 1);
      try {
        const file = dataURLtoFile(croppedBase64, `cropped_${Date.now()}.webp`);
        await uploadNormalizedDataOrFile(file);
        return;
      } catch {
        onUploadSuccess(croppedBase64);
      } finally {
        setActiveUploads((prev) => Math.max(0, prev - 1));
      }
    } else {
      onUploadSuccess(croppedBase64);
    }
  };

  const handleAddExternalUrl = () => {
    const clean = normalizeImageUrl(externalUrl);
    if (!clean) {
      setError('请输入有效的图片链接（支持 http/https 或 base64 data:image）');
      return;
    }
    setError(null);
    setExternalUrl('');
    setShowUrlInput(false);
    if (enableCrop) {
      setBase64ToCrop(clean);
    } else {
      onUploadSuccess(clean);
    }
  };

  return (
    <div className={`space-y-2 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <label className="block text-xs font-bold text-gray-700">{label}</label>
        {allowUrlInput && (
          <button
            type="button"
            onClick={() => setShowUrlInput((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
          >
            <Link2 className="h-3 w-3" />
            <span>{showUrlInput ? '收起链接' : '外链图片'}</span>
          </button>
        )}
      </div>

      {allowUrlInput && showUrlInput && (
        <div className="flex items-center gap-1.5">
          <input
            type="url"
            value={externalUrl}
            onChange={(e) => setExternalUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddExternalUrl();
              }
            }}
            placeholder="粘贴图片直链 https://..."
            className="allow-paste flex-1 rounded-xl border border-gray-200 px-3 py-2 text-xs text-gray-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-400"
          />
          <button
            type="button"
            onClick={handleAddExternalUrl}
            className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Check className="h-3.5 w-3.5" />
            添加
          </button>
        </div>
      )}

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragOver(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            processSelectedFiles(e.dataTransfer.files);
          }
        }}
        onClick={() => fileInputRef.current?.click()}
        className={`flex flex-col items-center justify-center border-2 border-dashed rounded-2xl p-5 bg-white cursor-pointer transition-all group min-h-[124px] ${
          isDragOver
            ? 'border-indigo-500 bg-indigo-50/40'
            : 'border-gray-200 hover:border-indigo-400 hover:bg-gray-50/70'
        }`}
      >
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleFileChange}
          accept={IMAGE_ACCEPT_TYPES}
          multiple={multiple}
          className="hidden"
        />

        {loading ? (
          <div className="flex flex-col items-center space-y-2">
            <Loader2 className="h-7 w-7 text-indigo-600 animate-spin" />
            <span className="text-xs text-gray-500 font-semibold">正在智能处理与上传图片...</span>
          </div>
        ) : (
          <div className="text-center space-y-1.5">
            <div className="inline-flex p-2.5 rounded-full bg-gray-100 group-hover:bg-indigo-50 text-gray-500 group-hover:text-indigo-600 transition-colors">
              <Upload className="h-5 w-5" />
            </div>
            <p className="text-xs font-bold text-gray-700">点击选择或拖拽图片到这里</p>
            <p className="text-[11px] text-gray-400">
              兼容 PNG / JPG / WebP / GIF / AVIF / SVG，自动适配画质与尺寸
            </p>
          </div>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50 border border-amber-100 text-amber-800 text-xs mt-1">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <AnimatePresence>
        {base64ToCrop && (
          <ImageCropper
            imageSrc={base64ToCrop}
            defaultAspectRatio={defaultAspectRatio}
            cropShape={cropShape}
            maxOutputDim={maxOutputDim}
            onCropComplete={handleCropComplete}
            onCancel={() => setBase64ToCrop(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
