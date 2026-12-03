import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import * as supabaseDb from '../lib/supabaseDb';
import { AppUser, Post, Series } from '../types';
import {
  getCachedAuthorAllPosts,
  getCachedAuthorSeries,
  getCachedPostByIdFresh,
  getCachedSeriesChapters,
  invalidateAuthorDataCache,
  invalidatePostCache,
  isQuotaPaused,
  isRateLimitOrTransientError,
  markQuotaPaused,
  setCachedAuthorSeries,
  upsertCachedPost,
} from '../utils/dataCache';
import {
  ArrowLeft,
  Save,
  Play,
  Loader2,
  Image as ImageIcon,
  Crop,
  RotateCcw,
  Edit3,
  Eye,
  ShieldAlert,
  CheckCircle,
  Tag,
  Calendar,
  Search,
  Check,
  X,
  Plus,
  BookOpen,
  Award,
  Sparkles,
  Wand2,
  AlertCircle,
  Undo2,
  Redo2,
  Bold,
  Italic,
  Strikethrough,
  Quote,
  Heading2,
  Heading3,
  Minus,
  Maximize2,
  Minimize2,
  Copy,
  Scissors,
  ClipboardPaste,
  ChevronDown,
  ChevronUp,
  Replace,
  MessageSquareQuote,
  RefreshCw,
  Link2,
  Upload,
} from 'lucide-react';
import ImageUploader from './ImageUploader';
import ImageCropper from './ImageCropper';
import MarkdownRenderer from './MarkdownRenderer';
import { motion, AnimatePresence } from 'motion/react';
import { TAG_CATEGORIES, AVAILABLE_TAGS } from '../utils/tagConstants';
import { IMAGE_ACCEPT_TYPES, isSupportedImageFile } from '../utils/imageUtils';
import {
  containsDataImageUri,
  getDisplayImageUrl,
  isDataImageUri,
  isPersistedImageUrl,
  sanitizePersistedImageUrl,
  uploadImageToCloudinary,
} from '../utils/cloudinary';
import { postApiJson } from '../utils/apiClient';
import { safeLocalStorage } from '../utils/safeStorage';
import { useOverlayBackHandler } from '../utils/backNavigation';

// Chinese number parsing helper for chapter detection
function chineseToNumber(str: string): number {
  const digits: Record<string, number> = {
    零: 0, 一: 1, 二: 2, 三: 3, 四: 4,
    五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
  };
  if (!str) return 1;
  if (str.length === 1 && digits[str] !== undefined) return digits[str];
  if (str.length === 2) {
    if (str.startsWith('十')) return 10 + (digits[str[1]] || 0);
    if (str.endsWith('十')) return (digits[str[0]] || 1) * 10;
  }
  if (str.length === 3 && str[1] === '十') {
    return (digits[str[0]] || 1) * 10 + (digits[str[2]] || 0);
  }
  const num = parseInt(str, 10);
  return isNaN(num) ? 1 : num;
}

function parseChapterNumber(text: string): number | null {
  if (!text) return null;
  const arabicMatch = text.match(/(?:第\s*|part\s*|chapter\s*|vol(?:ume)?\.?\s*|#\s*)(\d+)/i);
  if (arabicMatch && arabicMatch[1]) {
    return parseInt(arabicMatch[1], 10);
  }
  const chineseMatch = text.match(/第\s*([一二三四五六七八九十百]+)\s*[章节篇回部话期]/);
  if (chineseMatch && chineseMatch[1]) {
    return chineseToNumber(chineseMatch[1]);
  }
  return null;
}

// Count CJK characters + English/numeric word tokens cleanly
function countReadableWords(text: string): number {
  if (!text) return 0;
  const stripped = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  const cjk = (stripped.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
  const nonCjkTokens = (stripped.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ').match(/[A-Za-z0-9_'-]+/g) || []).length;
  return cjk + nonCjkTokens;
}

interface WriteProps {
  user: AppUser | null;
  draftId?: string | null;
  onNavigate: (route: string) => void;
  onBack?: () => void;
}

interface SeriesChapterRef {
  id: string;
  title: string;
  order: number;
}

interface SelectionPolishSuggestion {
  replacement: string;
  styleTag: string;
  reason: string;
}

interface TitlePolishSuggestion {
  title: string;
  styleTag: string;
  reason: string;
}

interface ContextMenuState {
  open: boolean;
  x: number;
  y: number;
  selStart: number;
  selEnd: number;
  selectedText: string;
}

export default function Write({ user, draftId, onNavigate, onBack }: WriteProps) {
  const isOwner = user && (user.role === 'owner' || user.email === 'zhoyilee@gmail.com');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [isR18, setIsR18] = useState(false);
  const [status, setStatus] = useState<'draft' | 'published'>('draft');
  const [isSaving, setIsSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [coverImage, setCoverImage] = useState('');
  const [croppingTarget, setCroppingTarget] = useState<{ url: string; mode: 'cover' | 'gallery'; index?: number } | null>(null);
  const [isUploadingCroppedImage, setIsUploadingCroppedImage] = useState(false);
  const [activeTab, setActiveTab] = useState<'edit' | 'preview'>('edit');

  // Toast feedback state (replaces window.alert)
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    setToast({ message, type });
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Studio & authoring states
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [showFindReplace, setShowFindReplace] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [showQuickImageModal, setShowQuickImageModal] = useState(false);
  const [quickImageUrl, setQuickImageUrl] = useState('');
  const [quickImageAlt, setQuickImageAlt] = useState('');
  const [isUploadingEditorImage, setIsUploadingEditorImage] = useState(false);
  const [isEditorDragOver, setIsEditorDragOver] = useState(false);

  // Undo / Redo stacks for editor & AI edits
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const quickFileInputRef = useRef<HTMLInputElement | null>(null);

  // Track live editor selection (for both touch floating bar & right-click menu)
  const [editorSelection, setEditorSelection] = useState<{ start: number; end: number; text: string }>({
    start: 0,
    end: 0,
    text: '',
  });

  // Custom right-click context menu state
  const [contextMenu, setContextMenu] = useState<ContextMenuState>({
    open: false,
    x: 0,
    y: 0,
    selStart: 0,
    selEnd: 0,
    selectedText: '',
  });

  // AI Selected-Text Polish Drawer/Modal state
  const [aiSelectionModal, setAiSelectionModal] = useState<{
    open: boolean;
    start: number;
    end: number;
    originalText: string;
    beforeContext: string;
    afterContext: string;
    direction: string;
    loading: boolean;
    error: string | null;
    suggestions: SelectionPolishSuggestion[];
  }>({
    open: false,
    start: 0,
    end: 0,
    originalText: '',
    beforeContext: '',
    afterContext: '',
    direction: '',
    loading: false,
    error: null,
    suggestions: [],
  });

  // AI Title Polish Panel state
  const [aiTitlePanel, setAiTitlePanel] = useState<{
    open: boolean;
    direction: string;
    loading: boolean;
    error: string | null;
    suggestions: TitlePolishSuggestion[];
  }>({
    open: false,
    direction: '',
    loading: false,
    error: null,
    suggestions: [],
  });

  // Metadata states
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [showTagModal, setShowTagModal] = useState(false);
  const [tagSearchQuery, setTagSearchQuery] = useState('');
  const [activeTagTab, setActiveTagTab] = useState<string>('全部');
  const [publishAt, setPublishAt] = useState<string>('');
  const [isPinned, setIsPinned] = useState<boolean>(false);
  const [minLevel, setMinLevel] = useState<number>(1);

  // Series/连载 states (now placed prioritized ABOVE Title!)
  const [seriesId, setSeriesId] = useState('');
  const [seriesTitle, setSeriesTitle] = useState('');
  const [seriesOrder, setSeriesOrder] = useState<number>(1);
  const [authorSeries, setAuthorSeries] = useState<any[]>([]);
  const [seriesCountsMap, setSeriesCountsMap] = useState<Record<string, number>>({});
  const [authorPostsCache, setAuthorPostsCache] = useState<any[]>([]);
  const [seriesChapters, setSeriesChapters] = useState<SeriesChapterRef[]>([]);
  const [showSeriesChaptersList, setShowSeriesChaptersList] = useState(false);
  const [isCreatingNewSeries, setIsCreatingNewSeries] = useState(false);
  const [newSeriesTitle, setNewSeriesTitle] = useState('');
  const [newSeriesDesc, setNewSeriesDesc] = useState('');
  const [newSeriesStatus, setNewSeriesStatus] = useState<'ongoing' | 'completed' | 'hiatus'>('ongoing');
  const [creatingSeriesLoading, setCreatingSeriesLoading] = useState(false);

  useOverlayBackHandler(
    aiSelectionModal.open,
    () => setAiSelectionModal((prev) => ({ ...prev, open: false })),
    { closeOnEscape: true }
  );
  useOverlayBackHandler(
    aiTitlePanel.open,
    () => setAiTitlePanel((prev) => ({ ...prev, open: false })),
    { closeOnEscape: true }
  );
  useOverlayBackHandler(
    contextMenu.open,
    () => setContextMenu((prev) => ({ ...prev, open: false })),
    { closeOnEscape: true }
  );
  useOverlayBackHandler(showTagModal, () => setShowTagModal(false), { closeOnEscape: true });
  useOverlayBackHandler(showQuickImageModal, () => setShowQuickImageModal(false), {
    closeOnEscape: true,
  });
  useOverlayBackHandler(showFindReplace, () => setShowFindReplace(false), { closeOnEscape: true });
  useOverlayBackHandler(showSeriesChaptersList, () => setShowSeriesChaptersList(false), {
    closeOnEscape: true,
  });
  useOverlayBackHandler(isCreatingNewSeries, () => setIsCreatingNewSeries(false), {
    closeOnEscape: true,
  });
  useOverlayBackHandler(isFocusMode, () => setIsFocusMode(false), { closeOnEscape: true });

  // Smart series recognition & order recommendation states
  const [suggestedSeries, setSuggestedSeries] = useState<{ series: any; order: number } | null>(null);
  const [dismissedSuggestion, setDismissedSuggestion] = useState(false);
  const [occupiedOrdersMap, setOccupiedOrdersMap] = useState<Record<number, string>>({});

  const currentPostIdRef = useRef<string>(draftId || supabaseDb.generateId());

  const selectedSeriesObj = useMemo(
    () => authorSeries.find((s) => s.id === seriesId) || null,
    [authorSeries, seriesId]
  );

  const wordCount = useMemo(() => countReadableWords(content), [content]);
  const estimatedReadMinutes = useMemo(() => Math.max(1, Math.ceil(wordCount / 380)), [wordCount]);

  // Helper to update content with undo support
  const applyContentChange = useCallback(
    (nextContent: string, pushUndo = true) => {
      if (pushUndo && nextContent !== content) {
        setUndoStack((prev) => [...prev.slice(-39), content]);
        setRedoStack([]);
      }
      setContent(nextContent);
    },
    [content]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-39), content]);
    setContent(previous);
  }, [undoStack, content]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-39), content]);
    setContent(next);
  }, [redoStack, content]);

  // Sync series metadata using cached/local posts (avoids redundant server-only scans)
  const syncSeriesMetadata = async (targetSeriesId: string, latestPost?: { id: string; isR18?: boolean }) => {
    if (!targetSeriesId || !user) return;
    try {
      const merged = new Map<string, any>();
      authorPostsCache.forEach((p: any) => {
        if (p.seriesId === targetSeriesId) {
          merged.set(p.id, p);
        }
      });
      if (latestPost) {
        merged.set(latestPost.id, latestPost);
      }
      try {
        const pubChapters = await getCachedSeriesChapters(targetSeriesId, true);
        pubChapters.forEach((p) => merged.set(p.id, p));
      } catch {
        // Fallback to local count
      }

      const postsInSeries = Array.from(merged.values());
      const count = postsInSeries.length;
      const hasR18 = postsInSeries.some((p) => p.isR18 === true);
      setSeriesCountsMap((prev) => ({ ...prev, [targetSeriesId]: count }));

      await supabaseDb.updateSeries(targetSeriesId, {
        postsCount: count,
        hasR18Content: hasR18,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.warn('Failed to sync series metadata:', err);
    }
  };

  // Fetch author series & author posts once via TTL cache (zero N+1 series loops)
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const loadAuthorSeriesAndCounts = async () => {
      try {
        const [list, allAuthorPosts] = await Promise.all([
          getCachedAuthorSeries(user.uid),
          getCachedAuthorAllPosts(user.uid),
        ]);
        if (cancelled) return;
        setAuthorSeries(list);
        setAuthorPostsCache(allAuthorPosts);

        const nextCounts: Record<string, number> = {};
        list.forEach((s) => {
          const normalizedSeriesTitle = typeof s.title === 'string' ? s.title.trim() : '';
          let count = 0;
          allAuthorPosts.forEach((p: any) => {
            const pSeriesTitle = typeof p.seriesTitle === 'string' ? p.seriesTitle.trim() : '';
            if (p.seriesId === s.id || (!p.seriesId && normalizedSeriesTitle && pSeriesTitle === normalizedSeriesTitle)) {
              count++;
            }
          });
          nextCounts[s.id] = count > 0 ? count : (s.postsCount || 0);
        });

        setSeriesCountsMap(nextCounts);
      } catch (err) {
        console.error('Failed to load author series list:', err);
      }
    };
    loadAuthorSeriesAndCounts();
    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  // Load posts in selected series using local authorPostsCache + cached published chapters
  useEffect(() => {
    if (!seriesId || !user) {
      setOccupiedOrdersMap({});
      setSeriesChapters([]);
      return;
    }
    let cancelled = false;
    const loadSeriesChapters = async () => {
      try {
        const merged = new Map<string, any>();
        const targetSeries = authorSeries.find((s) => s.id === seriesId);
        const normalizedTargetTitle = (seriesTitle || targetSeries?.title || '').trim();

        authorPostsCache.forEach((p: any) => {
          const pTitle = typeof p.seriesTitle === 'string' ? p.seriesTitle.trim() : '';
          if (p.seriesId === seriesId || (!p.seriesId && normalizedTargetTitle && pTitle === normalizedTargetTitle)) {
            merged.set(p.id, p);
          }
        });

        try {
          const pubChapters = await getCachedSeriesChapters(seriesId);
          pubChapters.forEach((p) => merged.set(p.id, p));
        } catch {
          // ignore fallback error
        }

        if (cancelled) return;

        const ordersMap: Record<number, string> = {};
        const chaptersList: SeriesChapterRef[] = [];
        merged.forEach((data, id) => {
          const orderNum = Number(data.seriesOrder) || 1;
          const chapTitle = (data.title || '').trim() || `第 ${orderNum} 篇`;
          if (id !== currentPostIdRef.current) {
            ordersMap[orderNum] = chapTitle;
            chaptersList.push({ id, title: chapTitle, order: orderNum });
          }
        });
        chaptersList.sort((a, b) => a.order - b.order);
        setOccupiedOrdersMap(ordersMap);
        setSeriesChapters(chaptersList);

        // Keep dropdown count in sync with actual loaded chapters (in-memory only to avoid extra Firestore writes on load)
        const actualTotal = merged.size;
        setSeriesCountsMap((prev) => ({ ...prev, [seriesId]: actualTotal }));

        if (!draftId) {
          let candidate = 1;
          while (ordersMap[candidate]) {
            candidate++;
          }
          setSeriesOrder(candidate);
        }
      } catch (err) {
        console.error('Failed to load series chapters:', err);
      }
    };
    loadSeriesChapters();
    return () => {
      cancelled = true;
    };
  }, [seriesId, seriesTitle, user, isOwner, draftId, authorSeries, authorPostsCache]);

  // Real-time smart series detection from title or content
  useEffect(() => {
    if (seriesId || dismissedSuggestion || !authorSeries.length || (!title && !content)) {
      setSuggestedSeries(null);
      return;
    }

    let matched: any = null;
    let detectedOrder: number | null = null;

    for (const s of authorSeries) {
      if (!s.title) continue;
      const hasSeriesInTitle = title.includes(`《${s.title}》`) || title.includes(s.title);
      const hasSeriesInBody = content.slice(0, 300).includes(`《${s.title}》`) || content.slice(0, 300).includes(s.title);

      if (hasSeriesInTitle || hasSeriesInBody) {
        matched = s;
        detectedOrder = parseChapterNumber(title) || parseChapterNumber(content.slice(0, 300));
        break;
      }
    }

    if (matched) {
      const knownCount = seriesCountsMap[matched.id] ?? Number(matched.postsCount || 0);
      const finalOrder = detectedOrder || knownCount + 1 || 1;
      setSuggestedSeries({ series: matched, order: finalOrder });
    } else {
      setSuggestedSeries(null);
    }
  }, [title, content, seriesId, authorSeries, seriesCountsMap, dismissedSuggestion]);

  // Load existing draft or set up a new document ID
  useEffect(() => {
    const loadPost = async () => {
      if (!user) return;

      let dbTitle = '';
      let dbContent = '';
      let dbImages: string[] = [];
      let dbCoverImage = '';
      let dbStatus: 'draft' | 'published' = 'draft';
      let dbIsR18 = false;
      let dbTags: string[] = [];
      let dbPublishAt = '';
      let dbIsPinned = false;
      let dbMinLevel = 1;
      let dbSeriesId = '';
      let dbSeriesTitle = '';
      let dbSeriesOrder = 1;

      if (draftId) {
        try {
          const data = await getCachedPostByIdFresh(draftId, 60 * 1000);
          if (data) {
            dbTitle = data.title || '';
            dbContent = data.content || '';
            dbImages = data.images || [];
            dbCoverImage = data.coverImage || '';
            dbStatus = data.status || 'draft';
            dbIsR18 = data.isR18 || false;
            dbTags = data.tags || [];
            dbPublishAt = data.publishAt || '';
            dbIsPinned = data.isPinned || false;
            dbMinLevel = (data as any).minLevel || 1;
            dbSeriesId = data.seriesId || '';
            dbSeriesTitle = data.seriesTitle || '';
            dbSeriesOrder = data.seriesOrder !== undefined ? data.seriesOrder : 1;
            if (data.shortId) {
              shortIdRef.current = String(data.shortId);
            }
            currentPostIdRef.current = draftId;
          }
        } catch (err) {
          console.error('Failed to load article draft:', err);
        }
      }

      const cacheKey = draftId
        ? `pending_draft_${user.uid}_${draftId}`
        : `pending_draft_${user.uid}_new`;
      const cached = safeLocalStorage.getItem(cacheKey);
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (
            parsed &&
            (parsed.title !== dbTitle ||
              parsed.content !== dbContent ||
              parsed.isR18 !== dbIsR18 ||
              parsed.coverImage !== dbCoverImage ||
              parsed.images?.length !== dbImages.length ||
              parsed.tags?.length !== dbTags.length ||
              parsed.minLevel !== dbMinLevel ||
              parsed.seriesId !== dbSeriesId)
          ) {
            setTitle(parsed.title || '');
            setContent(parsed.content || '');
            setImages(parsed.images || dbImages);
            setCoverImage(parsed.coverImage !== undefined ? parsed.coverImage : dbCoverImage);
            setIsR18(parsed.isR18 !== undefined ? parsed.isR18 : dbIsR18);
            setSelectedTags(parsed.tags || dbTags);
            setPublishAt(parsed.publishAt || dbPublishAt);
            setIsPinned(parsed.isPinned !== undefined ? parsed.isPinned : dbIsPinned);
            setMinLevel(parsed.minLevel !== undefined ? parsed.minLevel : dbMinLevel);
            setSeriesId(parsed.seriesId !== undefined ? parsed.seriesId : dbSeriesId);
            setSeriesTitle(parsed.seriesTitle !== undefined ? parsed.seriesTitle : dbSeriesTitle);
            setSeriesOrder(parsed.seriesOrder !== undefined ? parsed.seriesOrder : dbSeriesOrder);
            setStatus(dbStatus);
            return;
          }
        } catch (e) {
          console.error('Failed to parse local draft cache:', e);
        }
      }

      setTitle(dbTitle);
      setContent(dbContent);
      setImages(dbImages);
      setCoverImage(dbCoverImage);
      setIsR18(dbIsR18);
      setSelectedTags(dbTags);
      setPublishAt(dbPublishAt);
      setIsPinned(dbIsPinned);
      setMinLevel(dbMinLevel);
      setStatus(dbStatus);
      setSeriesId(dbSeriesId);
      setSeriesTitle(dbSeriesTitle);
      setSeriesOrder(dbSeriesOrder);
    };

    loadPost();
  }, [draftId, user?.uid]);

  // Synchronize current inputs directly to localStorage cache on every change
  useEffect(() => {
    if (!user) return;
    if (title.trim() || content.trim() || seriesId) {
      const cacheKey = draftId
        ? `pending_draft_${user.uid}_${draftId}`
        : `pending_draft_${user.uid}_new`;
      safeLocalStorage.setItem(
        cacheKey,
        JSON.stringify({
          title,
          content,
          images,
          coverImage,
          isR18,
          tags: selectedTags,
          publishAt,
          isPinned,
          minLevel,
          seriesId,
          seriesTitle,
          seriesOrder,
          updatedAt: new Date().toISOString(),
        })
      );
    }
  }, [title, content, images, coverImage, isR18, selectedTags, publishAt, isPinned, minLevel, seriesId, seriesTitle, seriesOrder, user, draftId]);

  const lastCloudDraftHashRef = useRef<string>('');
  const quotaExceededRef = useRef<boolean>(false);
  const shortIdRef = useRef<string>('');

  const buildDraftHash = useCallback(() => {
    return JSON.stringify({
      title,
      content,
      imagesCount: images.length,
      coverImage,
      isR18,
      tags: selectedTags,
      publishAt,
      isPinned,
      minLevel,
      seriesId,
      seriesTitle,
      seriesOrder,
    });
  }, [title, content, images.length, coverImage, isR18, selectedTags, publishAt, isPinned, minLevel, seriesId, seriesTitle, seriesOrder]);

  const autoSaveDraft = useCallback(async (forceManual = false): Promise<boolean> => {
    if (!user) return false;
    if (!forceManual && (quotaExceededRef.current || isQuotaPaused())) return false;

    const currentHash = buildDraftHash();
    if (!forceManual && currentHash === lastCloudDraftHashRef.current) {
      return false;
    }

    setSaveStatus('saving');
    try {
      const now = new Date().toISOString();
      if (!shortIdRef.current) {
        if (draftId) {
          try {
            const existing = await supabaseDb.getPostById(currentPostIdRef.current);
            if (existing?.shortId) {
              shortIdRef.current = String(existing.shortId);
            }
          } catch (_) {}
        }
        if (!shortIdRef.current) {
          shortIdRef.current = Math.floor(100000 + Math.random() * 900000).toString();
        }
      }
      const existingShortId = shortIdRef.current;

      if (isDataImageUri(coverImage) || images.some(isDataImageUri) || containsDataImageUri(content)) {
        setSaveStatus('error');
        return false;
      }

      const payload = {
        id: currentPostIdRef.current,
        title: title || '未命名草稿',
        content: content || '',
        authorId: user.uid,
        authorName: user.username,
        authorAvatar: sanitizePersistedImageUrl(user.avatar),
        images: images,
        coverImage: coverImage,
        status: status === 'published' ? ('published' as const) : ('draft' as const),
        createdAt: now,
        updatedAt: now,
        isR18: isR18,
        tags: selectedTags,
        publishAt: publishAt || null,
        isPinned: isPinned || false,
        minLevel: minLevel || 1,
        shortId: existingShortId,
        seriesId: seriesId || null,
        seriesTitle: seriesId ? seriesTitle : null,
        seriesOrder: seriesId ? Number(seriesOrder) || 1 : null,
      };

      await supabaseDb.upsertPost(payload as any);
      lastCloudDraftHashRef.current = currentHash;
      quotaExceededRef.current = false;
      setLastSaved(new Date().toLocaleTimeString());
      setSaveStatus('saved');
      if (payload.status === 'published') {
        upsertCachedPost(payload as any);
      }
      return true;
    } catch (err: any) {
      console.error('Autosave draft failed:', err);
      setSaveStatus('error');
      if (isRateLimitOrTransientError(err)) {
        quotaExceededRef.current = true;
        markQuotaPaused(true);
        showToast('云端网络或请求频率受限，已暂停云端自动同步（草稿已保存在本地浏览器）。', 'error');
      }
      return false;
    }
  }, [user, buildDraftHash, title, content, images, coverImage, status, isR18, selectedTags, publishAt, isPinned, minLevel, seriesId, seriesTitle, seriesOrder, showToast, draftId]);

  // Autosave timer: every 3 minutes to cloud Supabase (localStorage already saves every keystroke)
  useEffect(() => {
    const timer = window.setInterval(() => {
      if ((title.trim() || content.trim()) && !quotaExceededRef.current && !isQuotaPaused()) {
        void autoSaveDraft(false);
      }
    }, 180000);

    return () => window.clearInterval(timer);
  }, [title, content, autoSaveDraft]);

  const handleManualSave = async () => {
    setIsSaving(true);
    const ok = await autoSaveDraft(true);
    setIsSaving(false);
    if (ok) {
      showToast('草稿已保存至云端', 'success');
    } else if (!quotaExceededRef.current) {
      showToast('云端保存失败，请稍后重试（本地已自动缓存草稿）', 'error');
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;

    if (user.isMuted) {
      showToast('您已被管理员禁言，无法发布或修改文章。如有疑问请联系站长。', 'error');
      return;
    }

    if (!title.trim()) {
      showToast('请先填写文章标题', 'error');
      return;
    }
    if (!content.trim()) {
      showToast('请先撰写文章正文内容', 'error');
      return;
    }
    if (selectedTags.length < 3) {
      showToast(`请至少选择 3 个分类标签（当前已选 ${selectedTags.length} 个）`, 'error');
      setShowTagModal(true);
      return;
    }
    if (isDataImageUri(coverImage) || images.some(isDataImageUri) || containsDataImageUri(content)) {
      showToast('检测到未上传的本地 Base64 图片编码，请改用图片上传或外部链接后再发布。', 'error');
      return;
    }

    setIsSaving(true);
    try {
      const now = new Date().toISOString();
      const isScheduled = publishAt && new Date(publishAt) > new Date();

      let likes = 0;
      let likers: string[] = [];
      let existingShortId = shortIdRef.current || '';

      const cachedExisting = authorPostsCache.find((p) => p.id === currentPostIdRef.current);
      if (cachedExisting) {
        likes = cachedExisting.likes || 0;
        likers = cachedExisting.likers || [];
        existingShortId = cachedExisting.shortId || existingShortId;
      }

      if (draftId && !cachedExisting) {
        try {
          const existing = await supabaseDb.getPostById(currentPostIdRef.current);
          if (existing) {
            likes = existing.likes || 0;
            likers = existing.likers || [];
            existingShortId = existing.shortId || existingShortId;
          }
        } catch (_) {}
      }

      if (!existingShortId) {
        existingShortId = Math.floor(100000 + Math.random() * 900000).toString();
      }
      shortIdRef.current = existingShortId;

      const payload = {
        id: currentPostIdRef.current,
        title: title.trim(),
        content,
        authorId: user.uid,
        authorName: user.username,
        authorAvatar: sanitizePersistedImageUrl(user.avatar),
        images: images,
        coverImage: coverImage,
        likes,
        likers,
        status: 'published' as const,
        createdAt: cachedExisting?.createdAt || now,
        updatedAt: now,
        isR18: isR18,
        tags: selectedTags,
        publishAt: publishAt || null,
        isPinned: isPinned || false,
        minLevel: minLevel || 1,
        shortId: existingShortId,
        seriesId: seriesId || null,
        seriesTitle: seriesId ? seriesTitle : null,
        seriesOrder: seriesId ? Number(seriesOrder) || 1 : null,
      };

      try {
        await supabaseDb.upsertPost(payload as any);
        upsertCachedPost(payload as Post);
        invalidatePostCache(currentPostIdRef.current);
        invalidateAuthorDataCache(user.uid);

        const cacheKey = draftId
          ? `pending_draft_${user.uid}_${draftId}`
          : `pending_draft_${user.uid}_new`;
        safeLocalStorage.removeItem(cacheKey);

        if (seriesId) {
          await syncSeriesMetadata(seriesId, { id: currentPostIdRef.current, isR18 });
        }

        if (!isScheduled) {
          try {
            const followers = await supabaseDb.getFollowersOfAuthor(user.uid, 200);
            if (followers.length > 0) {
              const notifNow = new Date().toISOString();
              await supabaseDb.createNotificationsBulk(
                followers.map((followData) => ({
                  recipientId: followData.followerId,
                  senderId: user.uid,
                  senderName: user.username,
                  senderAvatar: user.avatar || '',
                  type: 'new_post',
                  title: '关注作者发布了新博文',
                  body: `您关注的作者「${user.username}」发布了新文章《${title.trim()}》`,
                  postId: currentPostIdRef.current,
                  postTitle: title.trim(),
                  read: false,
                  createdAt: notifNow,
                }))
              );
            }
          } catch (notifErr) {
            console.error('Failed to push notifications to followers:', notifErr);
          }
        }
      } catch (dbError: any) {
        if (isRateLimitOrTransientError(dbError)) {
          quotaExceededRef.current = true;
          markQuotaPaused(true);
          throw new Error('云端网络或请求速率暂时受限。您的内容已保存在本地浏览器草稿中，请勿清除浏览器缓存，稍后重试即可。');
        }
        throw dbError;
      }

      setSaveStatus('saved');
      showToast(
        isScheduled
          ? `文章已安排在 ${new Date(publishAt).toLocaleString()} 自动发布`
          : '文章发布成功，即将返回主页',
        'success'
      );
      window.setTimeout(() => onNavigate('home'), 650);
    } catch (err: any) {
      console.error('Failed to publish post:', err);
      showToast('发布失败：' + (err.message || '请稍后重试'), 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // Upload an image file to Cloudinary and insert Markdown at cursor
  const uploadAndInsertEditorImage = async (file: File, customAlt?: string) => {
    if (!isSupportedImageFile(file)) {
      showToast('不支持此图片格式，请选择 JPG / PNG / WebP / GIF / AVIF / BMP / SVG。', 'error');
      return;
    }
    setIsUploadingEditorImage(true);
    try {
      const uploaded = await uploadImageToCloudinary(file, {
        scene: 'post',
        filename: file.name,
        maxDimension: 1800,
      });

      const altText = (customAlt || file.name.replace(/\.[^/.]+$/, '') || '插图').trim();
      insertTextAtCursor(`\n![${altText}](${uploaded.secureUrl})\n`);
      setImages((prev) => (prev.includes(uploaded.secureUrl) ? prev : [...prev, uploaded.secureUrl]));
      showToast('图片已上传至云端并插入正文', 'success');
    } catch (err: any) {
      showToast(err?.message || '图片上传失败，请稍后重试。', 'error');
    } finally {
      setIsUploadingEditorImage(false);
    }
  };

  // Cursor / selection insertion helpers
  const insertTextAtCursor = (snippet: string) => {
    const el = textareaRef.current;
    const start = el ? el.selectionStart : content.length;
    const end = el ? el.selectionEnd : content.length;
    const next = content.slice(0, start) + snippet + content.slice(end);
    applyContentChange(next, true);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        const pos = start + snippet.length;
        textareaRef.current.setSelectionRange(pos, pos);
      }
    });
  };

  const wrapSelection = (before: string, after: string, fallbackPlaceholder: string, explicitRange?: { start: number; end: number }) => {
    const el = textareaRef.current;
    const start = explicitRange ? explicitRange.start : el ? el.selectionStart : content.length;
    const end = explicitRange ? explicitRange.end : el ? el.selectionEnd : content.length;
    const selected = content.slice(start, end);
    const inner = selected || fallbackPlaceholder;
    const next = content.slice(0, start) + before + inner + after + content.slice(end);
    applyContentChange(next, true);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        if (selected) {
          textareaRef.current.setSelectionRange(start + before.length, start + before.length + inner.length);
        } else {
          textareaRef.current.setSelectionRange(start + before.length, start + before.length + fallbackPlaceholder.length);
        }
      }
    });
  };

  const prefixLineSelection = (prefix: string, explicitRange?: { start: number; end: number }) => {
    const el = textareaRef.current;
    const start = explicitRange ? explicitRange.start : el ? el.selectionStart : 0;
    const lineStart = content.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    const next = content.slice(0, lineStart) + prefix + content.slice(lineStart);
    applyContentChange(next, true);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        const pos = start + prefix.length;
        textareaRef.current.setSelectionRange(pos, pos);
      }
    });
  };

  // Update tracked editor selection
  const syncSelectionFromTextarea = () => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const text = content.slice(start, end);
    setEditorSelection({ start, end, text });
  };

  // Close custom context menu when clicking outside or pressing Escape
  useEffect(() => {
    if (!contextMenu.open) return;
    const closeMenu = () => setContextMenu((prev) => ({ ...prev, open: false }));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    window.addEventListener('mousedown', closeMenu);
    window.addEventListener('scroll', closeMenu, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', closeMenu);
      window.removeEventListener('scroll', closeMenu, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [contextMenu.open]);

  // Custom Context Menu inside editor textarea (replaces Chrome inspect menu)
  const handleEditorContextMenu = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    e.stopPropagation();

    const el = textareaRef.current;
    const selStart = el ? el.selectionStart : 0;
    const selEnd = el ? el.selectionEnd : 0;
    const selectedText = content.slice(selStart, selEnd);
    setEditorSelection({ start: selStart, end: selEnd, text: selectedText });

    const menuWidth = 236;
    const menuHeight = selectedText.trim() ? 390 : 280;
    const x = Math.min(Math.max(12, e.clientX), Math.max(12, window.innerWidth - menuWidth - 12));
    const y = Math.min(Math.max(12, e.clientY), Math.max(12, window.innerHeight - menuHeight - 12));

    setContextMenu({
      open: true,
      x,
      y,
      selStart,
      selEnd,
      selectedText,
    });
  };

  // Trigger AI polish for selected phrase/word (reads full article)
  const requestSelectionPolish = async (
    params: {
      start: number;
      end: number;
      originalText: string;
      beforeContext: string;
      afterContext: string;
      direction: string;
    }
  ) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      showToast('当前处于离线状态，AI 词句润色需要联网后使用（正文草稿已保存在本地）。', 'error');
      return;
    }

    setAiSelectionModal({
      open: true,
      ...params,
      loading: true,
      error: null,
      suggestions: [],
    });

    try {
      const data = await postApiJson<{ suggestions?: any[] }>(
        '/api/ai/polish-selection',
        {
          selectedText: params.originalText,
          fullContent: content,
          title,
          seriesTitle: seriesId ? seriesTitle : '',
          beforeContext: params.beforeContext,
          afterContext: params.afterContext,
          direction: params.direction,
        },
        { fallbackError: 'AI 润色服务暂时不可用' }
      );
      setAiSelectionModal((prev) => ({
        ...prev,
        loading: false,
        suggestions: Array.isArray(data.suggestions) ? data.suggestions : [],
      }));
    } catch (err: any) {
      setAiSelectionModal((prev) => ({
        ...prev,
        loading: false,
        error: err?.message || 'AI 润色请求失败，请检查网络后重试。',
      }));
    }
  };

  const openSelectionPolishFromRange = (start: number, end: number, presetDirection = '') => {
    const rawSelected = content.slice(start, end);
    if (!rawSelected.trim()) {
      showToast('请先用鼠标或手指选中一段需要润色的词句', 'info');
      return;
    }
    // Trim leading/trailing whitespace bounds cleanly so replacement splices smoothly
    const leadingWs = rawSelected.length - rawSelected.trimStart().length;
    const trailingWs = rawSelected.length - rawSelected.trimEnd().length;
    const cleanStart = start + leadingWs;
    const cleanEnd = end - trailingWs;
    const originalText = content.slice(cleanStart, cleanEnd);
    const beforeContext = content.slice(Math.max(0, cleanStart - 160), cleanStart);
    const afterContext = content.slice(cleanEnd, Math.min(content.length, cleanEnd + 160));

    setContextMenu((prev) => ({ ...prev, open: false }));
    requestSelectionPolish({
      start: cleanStart,
      end: cleanEnd,
      originalText,
      beforeContext,
      afterContext,
      direction: presetDirection,
    });
  };

  const applySelectionSuggestion = (replacement: string) => {
    const { start, end } = aiSelectionModal;
    const next = content.slice(0, start) + replacement + content.slice(end);
    applyContentChange(next, true);
    setAiSelectionModal((prev) => ({ ...prev, open: false }));
    showToast('已采用 AI 润色建议替换原文（可点击撤销恢复）', 'success');
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(start, start + replacement.length);
        setEditorSelection({ start, end: start + replacement.length, text: replacement });
      }
    });
  };

  // Trigger AI polish for Article Title (reads series name + previous titles + full content)
  const requestTitlePolish = async (directionOverride?: string) => {
    const activeDirection = directionOverride !== undefined ? directionOverride : aiTitlePanel.direction;
    if (!title.trim() && !content.trim() && !seriesTitle.trim()) {
      showToast('请先输入正文、暂定标题或关联系列，再使用 AI 标题润色。', 'info');
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      showToast('当前处于离线状态，AI 标题建议需要联网后使用（正文草稿已保存在本地）。', 'error');
      return;
    }

    setAiTitlePanel((prev) => ({
      ...prev,
      open: true,
      direction: activeDirection,
      loading: true,
      error: null,
    }));

    try {
      const previousTitles = seriesChapters.map((c) => `第${c.order}篇：${c.title}`);
      const data = await postApiJson<{ suggestions?: any[] }>(
        '/api/ai/polish-title',
        {
          currentTitle: title,
          content,
          seriesTitle: seriesId ? seriesTitle : '',
          seriesDescription: selectedSeriesObj?.description || '',
          seriesOrder: seriesId ? Number(seriesOrder) || 1 : null,
          previousTitles,
          direction: activeDirection,
        },
        { fallbackError: 'AI 标题润色服务暂时不可用' }
      );
      setAiTitlePanel((prev) => ({
        ...prev,
        loading: false,
        suggestions: Array.isArray(data.suggestions) ? data.suggestions : [],
      }));
    } catch (err: any) {
      setAiTitlePanel((prev) => ({
        ...prev,
        loading: false,
        error: err?.message || 'AI 标题润色请求失败，请重试。',
      }));
    }
  };

  // Pasting image support inside textarea
  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;

    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf('image') !== -1) {
        const file = items[i].getAsFile();
        if (!file) continue;
        e.preventDefault();
        await uploadAndInsertEditorImage(file, '粘贴配图');
        return;
      }
    }
  };

  // Drag & drop image onto textarea
  const handleEditorDrop = async (e: React.DragEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.dataTransfer?.files || []);
    const imageFiles = files.filter((f) => isSupportedImageFile(f));
    if (imageFiles.length === 0) return;

    e.preventDefault();
    e.stopPropagation();
    setIsEditorDragOver(false);
    for (const f of imageFiles) {
      await uploadAndInsertEditorImage(f);
    }
  };

  // Find & Replace helpers
  const findMatchesCount = useMemo(() => {
    if (!findQuery) return 0;
    return content.split(findQuery).length - 1;
  }, [content, findQuery]);

  const handleReplaceNext = () => {
    if (!findQuery) return;
    const idx = content.indexOf(findQuery);
    if (idx === -1) {
      showToast(`未找到「${findQuery}」`, 'info');
      return;
    }
    const next = content.slice(0, idx) + replaceQuery + content.slice(idx + findQuery.length);
    applyContentChange(next, true);
    showToast('已替换一处匹配文本', 'success');
  };

  const handleReplaceAll = () => {
    if (!findQuery) return;
    const count = content.split(findQuery).length - 1;
    if (count === 0) {
      showToast(`未找到「${findQuery}」`, 'info');
      return;
    }
    const next = content.split(findQuery).join(replaceQuery);
    applyContentChange(next, true);
    showToast(`已全部替换 ${count} 处`, 'success');
  };

  const handleAuxImageAdded = (url: string) => {
    setImages((prev) => (prev.includes(url) ? prev : [...prev, url]));
  };

  const removeAuxImage = (indexToRemove: number) => {
    const target = images[indexToRemove];
    setImages((prev) => prev.filter((_, idx) => idx !== indexToRemove));
    if (coverImage === target) {
      setCoverImage('');
    }
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  // Guard routing access: must be author/owner
  if (!user || (user.role !== 'author' && user.role !== 'owner')) {
    return (
      <div className="max-w-xl mx-auto mt-20 p-8 text-center bg-white rounded-2xl border border-zinc-200/80 shadow-xs">
        <h3 className="text-lg font-bold text-zinc-900 font-display">无权访问</h3>
        <p className="text-zinc-500 mt-2 text-sm">写作页仅限作者 (Author) 或管理员 (Owner) 访问。请联系站长开通权限。</p>
        <button
          onClick={() => (onBack ? onBack() : onNavigate('home'))}
          className="mt-6 px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-semibold hover:bg-indigo-500 transition-colors cursor-pointer"
        >
          返回上一页
        </button>
      </div>
    );
  }

  return (
    <motion.div
      id="write-page"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
      className={`mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-7 pb-20 sm:pb-12 ${isFocusMode ? 'max-w-4xl' : 'max-w-6xl'}`}
    >
      {/* Inline Non-Blocking Toast Banner */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.96 }}
            transition={{ duration: 0.18 }}
            className={`fixed top-16 left-1/2 -translate-x-1/2 z-[120] max-w-[92vw] sm:max-w-md px-4 py-2.5 rounded-2xl border shadow-xl backdrop-blur-md flex items-center gap-2.5 text-xs font-bold ${
              toast.type === 'success'
                ? 'bg-emerald-50/95 border-emerald-200 text-emerald-800'
                : toast.type === 'error'
                  ? 'bg-rose-50/95 border-rose-200 text-rose-800'
                  : 'bg-zinc-900/95 border-zinc-700 text-white'
            }`}
          >
            {toast.type === 'success' && <CheckCircle className="h-4 w-4 text-emerald-600 shrink-0" />}
            {toast.type === 'error' && <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />}
            {toast.type === 'info' && <Sparkles className="h-4 w-4 text-indigo-300 shrink-0" />}
            <span className="leading-snug">{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="ml-1 opacity-60 hover:opacity-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header operations */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3.5 mb-5 sm:mb-7 text-left">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => (onBack ? onBack() : onNavigate('home'))}
            className="p-2.5 rounded-xl bg-white border border-zinc-200/80 text-zinc-600 hover:text-zinc-900 transition-colors shadow-2xs cursor-pointer"
            title="返回上一页"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold font-display text-zinc-900">创作专栏博文</h1>
            <p className="text-xs text-zinc-500 mt-0.5">
              先选连载系列，再拟题与写作；右键或选中词句可由 AI 结合全文润色。
            </p>
          </div>
        </div>

        {/* Sync / Focus / Save / Publish Actions */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 self-start md:self-auto w-full md:w-auto justify-end">
          <span className="text-xs text-zinc-500 mr-auto md:mr-1">
            {saveStatus === 'saving' && (
              <span className="flex items-center gap-1.5 text-indigo-600">
                <Loader2 className="h-3 w-3 animate-spin" />
                正在自动备份...
              </span>
            )}
            {saveStatus === 'saved' && (
              <span className="flex items-center gap-1.5 text-emerald-600 font-medium">
                <CheckCircle className="h-3.5 w-3.5" />
                已备份 {lastSaved || '刚刚'}
              </span>
            )}
            {saveStatus === 'error' && <span className="text-rose-600">自动备份失败</span>}
            {saveStatus === 'idle' && lastSaved && <span className="text-zinc-400">已存草稿</span>}
          </span>

          <button
            type="button"
            onClick={() => setIsFocusMode((v) => !v)}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
              isFocusMode
                ? 'bg-zinc-900 text-white border-zinc-900'
                : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
            }`}
            title={isFocusMode ? '退出专注写作模式' : '切换沉浸专注写作模式'}
          >
            {isFocusMode ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{isFocusMode ? '退出专注' : '专注模式'}</span>
          </button>

          <button
            type="button"
            onClick={handleManualSave}
            title="手动保存云端草稿"
            className="flex items-center gap-1.5 px-3.5 py-2 border border-zinc-200 hover:border-zinc-300 rounded-xl text-xs font-semibold text-zinc-700 bg-white transition-all hover:bg-zinc-50 cursor-pointer shadow-2xs"
          >
            <Save className="h-3.5 w-3.5" />
            存草稿
          </button>

          <button
            type="button"
            onClick={handlePublish}
            disabled={isSaving}
            className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-semibold hover:bg-indigo-500 transition-all shadow-sm active:scale-95 disabled:opacity-50 cursor-pointer"
          >
            {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            发布博文
          </button>
        </div>
      </div>

      <div className={`grid grid-cols-1 gap-6 ${isFocusMode ? '' : 'lg:grid-cols-3'}`}>
        {/* Editor Main Segment */}
        <div className={`${isFocusMode ? 'w-full' : 'lg:col-span-2'} space-y-4 min-w-0`}>
          {/* PRIORITIZED SERIES / SERIALIZATION PANEL — PLACED ABOVE TITLE */}
          {!isFocusMode && (
            <section className="bg-white border border-zinc-200/85 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-3.5 text-left">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600">
                    <BookOpen className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-xs sm:text-sm font-bold text-zinc-900 font-display flex items-center gap-2">
                      所属连载系列（优先设定）
                      {seriesId ? (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-100">
                          《{seriesTitle}》· 第 {seriesOrder} 篇
                        </span>
                      ) : (
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-500">
                          独立单篇
                        </span>
                      )}
                    </h2>
                    <p className="text-[11px] text-zinc-500 mt-0.5">
                      先确定系列与章节顺序，下方「AI 润色标题」将自动阅读本系列名与过往章节命名风格。
                    </p>
                  </div>
                </div>

                {!isCreatingNewSeries && (
                  <button
                    type="button"
                    onClick={() => setIsCreatingNewSeries(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 text-[11px] font-bold text-zinc-700 cursor-pointer transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5 text-indigo-600" />
                    新建系列
                  </button>
                )}
              </div>

              {/* Smart Series Recognition Banner */}
              <AnimatePresence>
                {suggestedSeries && !seriesId && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    className="bg-indigo-50/75 border border-indigo-200/80 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="flex items-start gap-2">
                      <Sparkles className="h-4 w-4 text-indigo-600 shrink-0 mt-0.5" />
                      <div className="text-xs text-indigo-950">
                        检测到内容疑似属于系列 <span className="font-bold">《{suggestedSeries.series.title}》</span>
                        <span className="text-indigo-700 ml-1">（建议设为第 {suggestedSeries.order} 篇）</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSeriesId(suggestedSeries.series.id);
                          setSeriesTitle(suggestedSeries.series.title);
                          setSeriesOrder(suggestedSeries.order);
                          setSuggestedSeries(null);
                        }}
                        className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
                      >
                        <Wand2 className="h-3 w-3" />
                        一键关联
                      </button>
                      <button
                        type="button"
                        onClick={() => setDismissedSuggestion(true)}
                        className="px-2.5 py-1.5 bg-white border border-zinc-200 text-zinc-600 rounded-lg text-[11px] font-medium cursor-pointer"
                      >
                        忽略
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Series Dropdown + Order Selector Row */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                <div className={seriesId ? 'sm:col-span-8' : 'sm:col-span-12'}>
                  <select
                    value={seriesId}
                    onChange={(e) => {
                      const selId = e.target.value;
                      setSeriesId(selId);
                      if (selId === '') {
                        setSeriesTitle('');
                      } else {
                        const found = authorSeries.find((s) => s.id === selId);
                        setSeriesTitle(found ? found.title : '');
                      }
                    }}
                    className="block w-full rounded-xl border border-zinc-200 px-3 py-2.5 text-xs sm:text-sm text-zinc-800 bg-zinc-50/40 hover:bg-white focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-400 font-medium transition-colors"
                  >
                    <option value="">-- 不关联系列（作为独立单篇作品发布）--</option>
                    {authorSeries.map((s) => {
                      const realCount = seriesCountsMap[s.id] !== undefined ? seriesCountsMap[s.id] : (s.postsCount || 0);
                      return (
                        <option key={s.id} value={s.id}>
                          《{s.title}》{s.status === 'completed' ? ' [已完结]' : s.status === 'hiatus' ? ' [已停更]' : ''}（已有{' '}
                          {realCount} 篇）
                        </option>
                      );
                    })}
                  </select>
                </div>

                {seriesId && (
                  <div className="sm:col-span-4 flex items-center gap-2">
                    <span className="text-xs text-zinc-500 font-medium whitespace-nowrap">章节序号：</span>
                    <input
                      type="number"
                      min="1"
                      value={seriesOrder}
                      onChange={(e) => setSeriesOrder(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs sm:text-sm text-zinc-900 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-400 font-mono font-bold"
                    />
                  </div>
                )}
              </div>

              {/* Selected Series Quick Sequence Picker & Previous Chapter Titles Preview */}
              {seriesId && (
                <div className="bg-zinc-50/80 border border-zinc-200/70 rounded-xl p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-zinc-700">
                      快速选号（当前第 {seriesOrder} 篇）
                    </span>
                    {seriesChapters.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowSeriesChaptersList((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
                      >
                        <span>参考同系列已有 {seriesChapters.length} 篇标题</span>
                        {showSeriesChaptersList ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {Array.from(
                      { length: Math.max(8, Math.max(0, ...Object.keys(occupiedOrdersMap).map(Number)) + 2) },
                      (_, i) => i + 1
                    ).map((num) => {
                      const isSelected = seriesOrder === num;
                      const occupiedTitle = occupiedOrdersMap[num];
                      const isOccupied = Boolean(occupiedTitle);
                      return (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setSeriesOrder(num)}
                          title={isOccupied ? `第 ${num} 篇已有《${occupiedTitle}》` : `第 ${num} 篇（空闲）`}
                          className={`min-w-[32px] h-7 px-2 rounded-lg text-[11px] font-mono font-bold transition-all cursor-pointer relative ${
                            isSelected
                              ? 'bg-indigo-600 text-white shadow-xs ring-2 ring-indigo-200'
                              : isOccupied
                                ? 'bg-zinc-200/70 text-zinc-500 hover:bg-zinc-200'
                                : 'bg-white text-zinc-700 border border-zinc-200 hover:border-indigo-300 hover:text-indigo-600'
                          }`}
                        >
                          {num}
                        </button>
                      );
                    })}
                  </div>

                  {occupiedOrdersMap[seriesOrder] ? (
                    <p className="text-[11px] text-amber-700 flex items-center gap-1.5">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                      <span>第 {seriesOrder} 篇已有《{occupiedOrdersMap[seriesOrder]}》，如不希望重号可点击上方空白编号。</span>
                    </p>
                  ) : (
                    <p className="text-[11px] text-emerald-700 flex items-center gap-1.5">
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      <span>第 {seriesOrder} 篇为空闲推荐序号。</span>
                    </p>
                  )}

                  <AnimatePresence>
                    {showSeriesChaptersList && seriesChapters.length > 0 && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        className="overflow-hidden border-t border-zinc-200/70 pt-2.5"
                      >
                        <div className="flex flex-wrap gap-1.5">
                          {seriesChapters.map((chap) => (
                            <span
                              key={chap.id}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-zinc-200 text-[11px] text-zinc-700"
                            >
                              <span className="font-mono font-bold text-indigo-600">#{chap.order}</span>
                              <span>{chap.title}</span>
                            </span>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {/* Create New Series Inline Drawer */}
              <AnimatePresence>
                {isCreatingNewSeries && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden"
                  >
                    <div className="bg-zinc-50 p-3.5 rounded-xl border border-zinc-200 space-y-2.5 mt-1">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold text-zinc-800 flex items-center gap-1.5">
                          <BookOpen className="h-3.5 w-3.5 text-indigo-600" />
                          新建连载系列专栏
                        </h4>
                        <button
                          type="button"
                          onClick={() => setIsCreatingNewSeries(false)}
                          className="text-xs text-zinc-500 hover:text-zinc-800 font-semibold cursor-pointer"
                        >
                          取消
                        </button>
                      </div>
                      <input
                        type="text"
                        placeholder="系列名称（如：星落、长夜尽头）"
                        value={newSeriesTitle}
                        onChange={(e) => setNewSeriesTitle(e.target.value)}
                        className="block w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs text-zinc-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100"
                      />
                      <textarea
                        placeholder="系列简介，简要介绍背景设定或故事主线（AI 润色标题也会参考此简介）..."
                        value={newSeriesDesc}
                        onChange={(e) => setNewSeriesDesc(e.target.value)}
                        className="block w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs text-zinc-800 bg-white focus:outline-none h-16 resize-none"
                      />
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <select
                          value={newSeriesStatus}
                          onChange={(e) => setNewSeriesStatus(e.target.value as any)}
                          className="block w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs text-zinc-800 bg-white focus:outline-none"
                        >
                          <option value="ongoing">连载中 (Ongoing)</option>
                          <option value="completed">已完结 (Completed)</option>
                          <option value="hiatus">已停更 (Hiatus)</option>
                        </select>
                        <button
                          type="button"
                          disabled={creatingSeriesLoading}
                          onClick={async () => {
                            if (!newSeriesTitle.trim()) {
                              showToast('请输入新系列名称', 'error');
                              return;
                            }
                            setCreatingSeriesLoading(true);
                            try {
                              const newSeriesId = supabaseDb.generateId();
                              const now = new Date().toISOString();
                              const createdSeries: Series = {
                                id: newSeriesId,
                                title: newSeriesTitle.trim(),
                                description: newSeriesDesc.trim(),
                                authorId: user.uid,
                                authorName: user.username,
                                status: newSeriesStatus,
                                postsCount: 1,
                                hasR18Content: isR18,
                                createdAt: now,
                                updatedAt: now,
                              };
                              const savedSeries = await supabaseDb.createSeries(createdSeries);

                              setAuthorSeries((prev) => {
                                const nextList = [savedSeries, ...prev];
                                setCachedAuthorSeries(user.uid, nextList);
                                return nextList;
                              });

                              setSeriesId(savedSeries.id);
                              setSeriesTitle(newSeriesTitle.trim());
                              setNewSeriesTitle('');
                              setNewSeriesDesc('');
                              setNewSeriesStatus('ongoing');
                              setIsCreatingNewSeries(false);
                              showToast(`已创建并关联系列《${createdSeries.title}》`, 'success');
                            } catch (err) {
                              console.error('Failed to create series:', err);
                              showToast('创建系列失败，请检查权限后重试', 'error');
                            } finally {
                              setCreatingSeriesLoading(false);
                            }
                          }}
                          className="py-2 px-3 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-all disabled:opacity-50 cursor-pointer"
                        >
                          {creatingSeriesLoading ? '正在创建...' : '确认创建并关联'}
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          )}

          {/* ARTICLE TITLE INPUT + AI TITLE POLISH */}
          <div className="space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2 sm:items-stretch">
              <input
                type="text"
                required
                placeholder="请输入文章标题..."
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="flex-1 bg-white border border-zinc-200 rounded-xl px-4 py-3 text-base sm:text-lg font-bold font-display text-zinc-900 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-400 transition-all"
              />
              <button
                type="button"
                onClick={() => {
                  if (aiTitlePanel.open && aiTitlePanel.suggestions.length > 0) {
                    setAiTitlePanel((prev) => ({ ...prev, open: !prev.open }));
                  } else {
                    requestTitlePolish();
                  }
                }}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-0 rounded-xl bg-indigo-50/85 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/85 text-xs font-bold shadow-2xs transition-all cursor-pointer shrink-0 active:scale-[0.98]"
              >
                {aiTitlePanel.loading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                )}
                <span>AI 润色标题</span>
                {seriesId && (
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-white/90 text-indigo-600 border border-indigo-200/70">
                    结合系列
                  </span>
                )}
              </button>
            </div>

            {/* AI Title Polish Drawer */}
            <AnimatePresence>
              {aiTitlePanel.open && (
                <motion.div
                  initial={{ opacity: 0, y: -8, height: 0 }}
                  animate={{ opacity: 1, y: 0, height: 'auto' }}
                  exit={{ opacity: 0, y: -6, height: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden"
                >
                  <div className="bg-white border border-indigo-200/80 rounded-2xl p-4 shadow-sm space-y-3 text-left">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Wand2 className="h-4 w-4 text-indigo-600" />
                        <span className="text-xs font-bold text-zinc-900">AI 标题建议</span>
                        <span className="text-[11px] text-zinc-500">
                          {seriesId
                            ? `已读取《${seriesTitle}》系列${seriesChapters.length ? `及过往 ${seriesChapters.length} 篇标题` : ''} + 正文 ${wordCount} 字`
                            : `已读取正文 ${wordCount} 字与当前标题`}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAiTitlePanel((prev) => ({ ...prev, open: false }))}
                        className="p-1 text-zinc-400 hover:text-zinc-700 rounded-lg cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    {/* Style Direction Chips & Custom Hint */}
                    <div className="flex flex-col sm:flex-row gap-2">
                      <div className="flex flex-wrap gap-1.5 items-center">
                        {['延续系列风格', '诗意意境', '情绪张力', '凝练直白'].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => requestTitlePolish(preset)}
                            disabled={aiTitlePanel.loading}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                              aiTitlePanel.direction === preset
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-1 gap-1.5">
                        <input
                          type="text"
                          value={aiTitlePanel.direction}
                          onChange={(e) => setAiTitlePanel((prev) => ({ ...prev, direction: e.target.value }))}
                          placeholder="可选：补充取名要求（如四字古风、包含雨夜...）"
                          className="flex-1 min-w-0 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs text-zinc-800 focus:outline-none focus:ring-1 focus:ring-indigo-400"
                        />
                        <button
                          type="button"
                          disabled={aiTitlePanel.loading}
                          onClick={() => requestTitlePolish()}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold cursor-pointer shrink-0 disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3 w-3 ${aiTitlePanel.loading ? 'animate-spin' : ''}`} />
                          换一批
                        </button>
                      </div>
                    </div>

                    {aiTitlePanel.loading && (
                      <div className="py-5 flex items-center justify-center gap-2 text-xs text-zinc-500">
                        <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                        <span>正在通读系列脉络与正文构思标题...</span>
                      </div>
                    )}

                    {aiTitlePanel.error && !aiTitlePanel.loading && (
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center justify-between gap-2">
                        <span>{aiTitlePanel.error}</span>
                        <button
                          type="button"
                          onClick={() => requestTitlePolish()}
                          className="px-2.5 py-1 bg-white border border-rose-200 rounded-lg font-bold text-rose-700 cursor-pointer shrink-0"
                        >
                          重试
                        </button>
                      </div>
                    )}

                    {!aiTitlePanel.loading && !aiTitlePanel.error && aiTitlePanel.suggestions.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {aiTitlePanel.suggestions.map((item, idx) => (
                          <div
                            key={idx}
                            className="p-3 rounded-xl border border-zinc-200/80 bg-zinc-50/60 hover:bg-white hover:border-indigo-300 transition-all flex flex-col justify-between gap-2"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-100">
                                  {item.styleTag}
                                </span>
                              </div>
                              <p className="text-sm font-bold font-display text-zinc-900 leading-snug">{item.title}</p>
                              <p className="text-[11px] text-zinc-500 leading-relaxed">{item.reason}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setTitle(item.title);
                                setAiTitlePanel((prev) => ({ ...prev, open: false }));
                                showToast(`已将标题更新为《${item.title}》`, 'success');
                              }}
                              className="w-full py-1.5 rounded-lg bg-white hover:bg-indigo-600 text-indigo-700 hover:text-white border border-indigo-200 text-xs font-bold transition-colors cursor-pointer"
                            >
                              采用此标题
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* EDITOR / PREVIEW CONTAINER */}
          <div className="bg-white border border-zinc-200 rounded-2xl overflow-hidden shadow-2xs relative">
            {/* Top Tabs & Word Count Header */}
            <div className="flex flex-wrap border-b border-zinc-100 bg-zinc-50/70 px-2 sm:px-3 justify-between items-center gap-2">
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => setActiveTab('edit')}
                  className={`flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                    activeTab === 'edit'
                      ? 'border-indigo-600 text-indigo-600 bg-white font-bold'
                      : 'border-transparent text-zinc-500 hover:text-zinc-800'
                  }`}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  编辑正文
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('preview')}
                  className={`flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                    activeTab === 'preview'
                      ? 'border-indigo-600 text-indigo-600 bg-white font-bold'
                      : 'border-transparent text-zinc-500 hover:text-zinc-800'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  排版预览
                </button>
              </div>

              <div className="flex items-center gap-3 pr-1.5 text-[11px] text-zinc-500">
                {isUploadingEditorImage && (
                  <span className="inline-flex items-center gap-1 text-indigo-600 font-semibold">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    正在处理图片...
                  </span>
                )}
                <span className="font-mono">
                  {wordCount} 字 · 约 {estimatedReadMinutes} 分钟阅读
                </span>
              </div>
            </div>

            {/* Formatting & Author Tools Toolbar (shown in Edit mode) */}
            {activeTab === 'edit' && (
              <div className="border-b border-zinc-100 bg-white px-2.5 py-1.5 flex items-center gap-1 overflow-x-auto scrollbar-none">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={undoStack.length === 0}
                  title="撤销修改"
                  className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-100 disabled:opacity-30 cursor-pointer shrink-0"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={redoStack.length === 0}
                  title="重做"
                  className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-100 disabled:opacity-30 cursor-pointer shrink-0"
                >
                  <Redo2 className="h-3.5 w-3.5" />
                </button>
                <div className="w-px h-4 bg-zinc-200 mx-0.5 shrink-0" />
                <button
                  type="button"
                  onClick={() => prefixLineSelection('## ')}
                  title="二级标题"
                  className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-100 cursor-pointer shrink-0"
                >
                  <Heading2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => prefixLineSelection('### ')}
                  title="三级标题"
                  className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-100 cursor-pointer shrink-0"
                >
                  <Heading3 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => wrapSelection('**', '**', '加粗文字')}
                  title="加粗"
                  className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-100 cursor-pointer shrink-0"
                >
                  <Bold className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => wrapSelection('*', '*', '斜体文字')}
                  title="斜体"
                  className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-100 cursor-pointer shrink-0"
                >
                  <Italic className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => wrapSelection('~~', '~~', '删除线文字')}
                  title="删除线"
                  className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-100 cursor-pointer shrink-0"
                >
                  <Strikethrough className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => prefixLineSelection('> ')}
                  title="引用段落"
                  className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-100 cursor-pointer shrink-0"
                >
                  <Quote className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => wrapSelection('「', '」', '对话内容')}
                  title="插入中文直角引号「」"
                  className="px-2 py-1 rounded-lg text-xs font-bold text-zinc-600 hover:bg-zinc-100 cursor-pointer shrink-0"
                >
                  「」
                </button>
                <button
                  type="button"
                  onClick={() => insertTextAtCursor('\n\n---\n\n')}
                  title="章节分隔线"
                  className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-100 cursor-pointer shrink-0"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <div className="w-px h-4 bg-zinc-200 mx-0.5 shrink-0" />
                <button
                  type="button"
                  onClick={() => setShowQuickImageModal((v) => !v)}
                  title="插入图片或外链图片"
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold cursor-pointer shrink-0 ${
                    showQuickImageModal ? 'bg-indigo-50 text-indigo-700' : 'text-zinc-600 hover:bg-zinc-100'
                  }`}
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span>插图</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowFindReplace((v) => !v)}
                  title="查找与替换"
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold cursor-pointer shrink-0 ${
                    showFindReplace ? 'bg-indigo-50 text-indigo-700' : 'text-zinc-600 hover:bg-zinc-100'
                  }`}
                >
                  <Replace className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">查找替换</span>
                </button>

                {/* Selection-aware quick AI polish trigger for touch / mobile + desktop convenience */}
                {editorSelection.text.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => openSelectionPolishFromRange(editorSelection.start, editorSelection.end)}
                    className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold shadow-xs cursor-pointer shrink-0"
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>AI 润色选中 ({editorSelection.text.trim().length}字)</span>
                  </button>
                )}
              </div>
            )}

            {/* Quick Insert Image Panel (File or External URL) */}
            <AnimatePresence>
              {activeTab === 'edit' && showQuickImageModal && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden border-b border-zinc-100 bg-zinc-50/75"
                >
                  <div className="p-3 space-y-2.5 text-left">
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="url"
                        value={quickImageUrl}
                        onChange={(e) => setQuickImageUrl(e.target.value)}
                        placeholder="粘贴图片链接 (支持 https://...png/jpg/webp/gif/avif/svg)"
                        className="flex-1 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-800 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                      />
                      <input
                        type="text"
                        value={quickImageAlt}
                        onChange={(e) => setQuickImageAlt(e.target.value)}
                        placeholder="图片说明（可选）"
                        className="sm:w-36 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-800 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const trimmed = quickImageUrl.trim();
                          if (!isPersistedImageUrl(trimmed)) {
                            showToast('请输入有效的 http:// 或 https:// 图片地址（不支持 Base64 编码）', 'error');
                            return;
                          }
                          insertTextAtCursor(`\n![${quickImageAlt.trim() || '插图'}](${trimmed})\n`);
                          setImages((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
                          setQuickImageUrl('');
                          setQuickImageAlt('');
                          setShowQuickImageModal(false);
                          showToast('外部图片已插入正文', 'success');
                        }}
                        className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 cursor-pointer shrink-0"
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        插入链接图
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                      <span>或从本地选取图片（自动压缩兼容常见格式并保留 GIF 动图）：</span>
                      <div className="flex items-center gap-2">
                        <input
                          ref={quickFileInputRef}
                          type="file"
                          accept={IMAGE_ACCEPT_TYPES}
                          multiple
                          className="hidden"
                          onChange={async (e) => {
                            const files = Array.from(e.target.files || []);
                            for (const f of files) {
                              await uploadAndInsertEditorImage(f, quickImageAlt);
                            }
                            if (quickFileInputRef.current) quickFileInputRef.current.value = '';
                            setShowQuickImageModal(false);
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => quickFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-zinc-200 hover:bg-zinc-100 text-zinc-800 font-semibold cursor-pointer"
                        >
                          <Upload className="h-3.5 w-3.5 text-indigo-600" />
                          上传本地图片
                        </button>
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Find & Replace Drawer */}
            <AnimatePresence>
              {activeTab === 'edit' && showFindReplace && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden border-b border-zinc-100 bg-zinc-50/75"
                >
                  <div className="p-2.5 flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={findQuery}
                      onChange={(e) => setFindQuery(e.target.value)}
                      placeholder="查找文本..."
                      className="flex-1 min-w-[130px] rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-400"
                    />
                    <input
                      type="text"
                      value={replaceQuery}
                      onChange={(e) => setReplaceQuery(e.target.value)}
                      placeholder="替换为..."
                      className="flex-1 min-w-[130px] rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-400"
                    />
                    <span className="text-[11px] font-mono text-zinc-500 px-1">
                      {findQuery ? `${findMatchesCount} 处匹配` : '输入关键词'}
                    </span>
                    <button
                      type="button"
                      onClick={handleReplaceNext}
                      className="px-2.5 py-1.5 rounded-lg bg-white border border-zinc-200 hover:bg-zinc-100 text-xs font-semibold text-zinc-700 cursor-pointer"
                    >
                      替换下一个
                    </button>
                    <button
                      type="button"
                      onClick={handleReplaceAll}
                      className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      全部替换
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {activeTab === 'edit' ? (
              <div className="relative">
                <textarea
                  ref={textareaRef}
                  value={content}
                  onPaste={handlePaste}
                  onSelect={syncSelectionFromTextarea}
                  onKeyUp={syncSelectionFromTextarea}
                  onMouseUp={syncSelectionFromTextarea}
                  onContextMenu={handleEditorContextMenu}
                  onDragOver={(e) => {
                    if (e.dataTransfer?.types?.includes('Files')) {
                      e.preventDefault();
                      setIsEditorDragOver(true);
                    }
                  }}
                  onDragLeave={() => setIsEditorDragOver(false)}
                  onDrop={handleEditorDrop}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="撰写你的故事、同人设定、散文或见解... 支持 Markdown 排版、直接拖放或粘贴图片，选中词句后右键即可呼出专属润色菜单。"
                  className={`allow-paste allow-copy allow-right-click w-full min-h-[340px] sm:min-h-[480px] border-none p-4 sm:p-5 text-sm sm:text-[15px] font-sans text-zinc-800 resize-y focus:outline-none focus:ring-0 placeholder-zinc-400 leading-[1.85] transition-colors ${
                    isEditorDragOver ? 'bg-indigo-50/40' : 'bg-white'
                  }`}
                />
                {isEditorDragOver && (
                  <div className="pointer-events-none absolute inset-3 rounded-xl border-2 border-dashed border-indigo-400 bg-indigo-50/70 flex items-center justify-center">
                    <span className="text-xs font-bold text-indigo-700 bg-white px-3.5 py-2 rounded-xl shadow-xs">
                      松开手指/鼠标即可将图片插入正文
                    </span>
                  </div>
                )}

                {/* Subtle bottom editor hint bar */}
                <div className="px-4 py-2 border-t border-zinc-100 bg-zinc-50/50 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                  <span>提示：选中任意词句后右键（或点击工具栏「AI 润色选中」），AI 会通读全文给出建议供您决定是否替换。</span>
                  <span className="hidden sm:inline font-mono">支持拖放 / 粘贴 JPG·PNG·WebP·GIF·AVIF·SVG</span>
                </div>
              </div>
            ) : (
              <div className="p-4 sm:p-7 min-h-[340px] sm:min-h-[480px] bg-white overflow-y-auto text-left">
                {(title.trim() || seriesId) && (
                  <div className="mb-6 pb-4 border-b border-zinc-100 space-y-1.5">
                    {seriesId && (
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 text-[11px] font-bold">
                        <BookOpen className="h-3 w-3" />
                        <span>
                          《{seriesTitle}》· 第 {seriesOrder} 篇
                        </span>
                      </div>
                    )}
                    <h2 className="text-xl sm:text-2xl font-bold font-display text-zinc-900">
                      {title.trim() || '未命名文章'}
                    </h2>
                  </div>
                )}

                {content.trim() ? (
                  <MarkdownRenderer content={content} />
                ) : (
                  <p className="text-zinc-400 text-xs italic">这里还没有正文内容，切回「编辑正文」写几句再来看效果吧。</p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Sidebar (Hidden cleanly in Focus Mode) */}
        {!isFocusMode && (
          <div className="space-y-5">
            {/* Tags Panel */}
            <div className="bg-white p-5 rounded-2xl border border-zinc-200/80 shadow-2xs space-y-4">
              <h3 className="text-xs font-bold text-zinc-950 uppercase tracking-wider font-display flex items-center gap-1.5">
                <Tag className="h-4 w-4 text-indigo-500" />
                文章分类标签
              </h3>
              {selectedTags.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {selectedTags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-bold border border-indigo-100/60"
                    >
                      {tag}
                      <button
                        type="button"
                        onClick={() => toggleTag(tag)}
                        className="p-0.5 hover:bg-indigo-100 text-indigo-500 hover:text-indigo-800 rounded-md transition-colors cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-zinc-400 text-[11px] italic">请至少选择 3 个分类标签（数量无上限）</p>
              )}

              <button
                type="button"
                onClick={() => setShowTagModal(true)}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 bg-zinc-50 hover:bg-zinc-100 text-zinc-700 rounded-xl text-xs font-bold transition-all border border-zinc-200/80 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 text-indigo-500" />
                选择分类标签 ({selectedTags.length})
              </button>
            </div>

            {/* Sidebar Image Upload & Cover Manager */}
            <div className="bg-white p-5 rounded-2xl border border-zinc-200/80 shadow-2xs space-y-4 text-left">
              <h3 className="text-xs font-bold text-zinc-950 uppercase tracking-wider font-display flex items-center gap-1.5">
                <ImageIcon className="h-4 w-4 text-indigo-500" />
                文章配图 & 封面管理 ({images.length})
              </h3>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                兼容多种格式图片上传、拖放与外部链接。可对任意配图进行精细裁切，或一键插入正文。
              </p>

              <ImageUploader
                label="添加配图或贴图链接（支持多选）"
                onUploadSuccess={handleAuxImageAdded}
                scene="post"
                enableCrop={false}
                multiple={true}
                allowUrlInput={true}
                defaultAspectRatio="16:9"
              />

              {(images.length > 0 || coverImage) && (
                <div className="border-t border-zinc-100 pt-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-[11px] font-bold text-zinc-800 flex items-center gap-1.5">
                      <Crop className="h-3.5 w-3.5 text-indigo-500" />
                      当前封面预览
                    </h4>
                    <div className="flex items-center gap-1.5">
                      {(coverImage || images[0]) && (
                        <button
                          type="button"
                          disabled={isUploadingCroppedImage}
                          onClick={() => setCroppingTarget({ url: coverImage || images[0], mode: 'cover' })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[10px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          <Crop className="h-3 w-3" />
                          {isUploadingCroppedImage ? '上传中...' : '裁切封面'}
                        </button>
                      )}
                      {coverImage && (
                        <button
                          type="button"
                          onClick={() => setCoverImage('')}
                          className="inline-flex items-center gap-1 px-2 py-1 border border-zinc-200 text-zinc-600 bg-white rounded-lg text-[10px] font-bold cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          重置
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="relative aspect-video w-full rounded-xl overflow-hidden border border-zinc-200 bg-zinc-100">
                    <img
                      src={getDisplayImageUrl(coverImage || images[0], {
                        width: 800,
                        crop: 'limit',
                        quality: 'auto:good',
                      })}
                      alt="Current Cover"
                      className="w-full h-full object-cover object-center"
                      referrerPolicy="no-referrer"
                    />
                    <span className="absolute top-2 left-2 bg-zinc-900/75 backdrop-blur-xs text-white text-[10px] font-bold px-2 py-0.5 rounded-md">
                      封面图
                    </span>
                  </div>

                  {/* Gallery Thumbnails with Crop / Set Cover / Insert / Remove */}
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-semibold text-zinc-500 block">
                      图库操作（点击缩略图可设为封面 / 插入正文 / 单独裁切）：
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 gap-2">
                      {images.map((img, idx) => {
                        const isSelected = coverImage === img || (!coverImage && idx === 0);
                        return (
                          <div
                            key={`${img.slice(0, 32)}-${idx}`}
                            className={`rounded-xl overflow-hidden border bg-zinc-50 p-1.5 space-y-1.5 transition-all ${
                              isSelected ? 'border-indigo-500 ring-1 ring-indigo-200' : 'border-zinc-200'
                            }`}
                          >
                            <div
                              onClick={() => setCoverImage(img)}
                              className="relative aspect-video rounded-lg overflow-hidden bg-zinc-200 cursor-pointer"
                            >
                              <img
                                src={getDisplayImageUrl(img, {
                                  width: 400,
                                  crop: 'limit',
                                  quality: 'auto:good',
                                })}
                                alt={`配图 ${idx + 1}`}
                                className="w-full h-full object-cover"
                                referrerPolicy="no-referrer"
                              />
                              {isSelected && (
                                <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[9px] font-bold">
                                  封面
                                </span>
                              )}
                            </div>
                            <div className="flex items-center justify-between gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  insertTextAtCursor(`\n![配图${idx + 1}](${img})\n`);
                                  setActiveTab('edit');
                                  showToast('已将图片插入正文光标位置', 'success');
                                }}
                                className="flex-1 py-1 rounded-md bg-white border border-zinc-200 hover:bg-indigo-50 hover:text-indigo-700 text-[10px] font-semibold text-zinc-700 cursor-pointer"
                              >
                                插入正文
                              </button>
                              <button
                                type="button"
                                onClick={() => setCroppingTarget({ url: img, mode: 'gallery', index: idx })}
                                title="裁切这张图片"
                                className="p-1 rounded-md bg-white border border-zinc-200 hover:bg-zinc-100 text-zinc-600 cursor-pointer"
                              >
                                <Crop className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeAuxImage(idx)}
                                title="移除图片"
                                className="p-1 rounded-md bg-white border border-zinc-200 hover:bg-rose-50 text-rose-500 cursor-pointer"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Author Signing and High-level Permissions Panel */}
            <div className="bg-white p-5 rounded-2xl border border-zinc-200/80 shadow-2xs space-y-4">
              <h3 className="text-xs font-bold text-zinc-950 uppercase tracking-wider font-display flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-indigo-500" />
                高级发布与文章管理
              </h3>

              <div className="p-3 bg-zinc-50 rounded-xl border border-zinc-100 flex items-center justify-between">
                <span className="text-[11px] font-bold text-zinc-500">当前创作者等级:</span>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                    isOwner
                      ? 'bg-rose-100 text-rose-800 border border-rose-200'
                      : user?.level === 'vip'
                        ? 'bg-amber-100 text-amber-800 border border-amber-200'
                        : user?.level === 'signed'
                          ? 'bg-indigo-100 text-indigo-800 border border-indigo-200'
                          : 'bg-zinc-100 text-zinc-700'
                  }`}
                >
                  {isOwner
                    ? '👑 创办者 / 站长'
                    : user?.level === 'vip'
                      ? '👑 特邀作家'
                      : user?.level === 'signed'
                        ? '✒️ 签约作家'
                        : '📖 普通作者'}
                </span>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold text-zinc-700">定时发布时间</label>
                  {!(user?.level === 'signed' || user?.level === 'vip' || isOwner) && (
                    <span className="text-[9px] text-indigo-600 bg-indigo-50 font-semibold px-1.5 py-0.5 rounded">
                      🔒 签约专属
                    </span>
                  )}
                </div>
                <input
                  type="datetime-local"
                  disabled={!(user?.level === 'signed' || user?.level === 'vip' || isOwner)}
                  value={publishAt}
                  onChange={(e) => setPublishAt(e.target.value)}
                  className="block w-full rounded-xl border border-zinc-200 p-2.5 text-xs text-zinc-800 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 font-medium font-mono disabled:opacity-55 disabled:bg-zinc-50/50"
                />
                {publishAt && (user?.level === 'signed' || user?.level === 'vip' || isOwner) && (
                  <div className="flex items-center justify-between text-[10px] text-zinc-500 pt-1">
                    <span>预计：{new Date(publishAt).toLocaleString()}</span>
                    <button
                      type="button"
                      onClick={() => setPublishAt('')}
                      className="text-rose-600 hover:underline font-bold cursor-pointer"
                    >
                      重置为立即发布
                    </button>
                  </div>
                )}
              </div>

              <div className="border-t border-zinc-100 pt-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold text-zinc-700">作品置顶选项</label>
                  {!(user?.level === 'vip' || isOwner) && (
                    <span className="text-[9px] text-amber-600 bg-amber-50 font-semibold px-1.5 py-0.5 rounded">
                      🔒 特邀专属
                    </span>
                  )}
                </div>

                <label className="flex items-center gap-2 p-2.5 rounded-xl border border-zinc-200/80 hover:bg-zinc-50/50 transition-all cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!(user?.level === 'vip' || isOwner)}
                    checked={isPinned}
                    onChange={(e) => setIsPinned(e.target.checked)}
                    className="rounded text-indigo-600 focus:ring-indigo-500 h-4 w-4 border-zinc-300 disabled:opacity-50"
                  />
                  <div className="text-left">
                    <span className="block text-xs font-bold text-zinc-800">在您的个人主页置顶显示</span>
                    <span className="block text-[9px] text-zinc-400">将本作品固定在您的主页列表顶端。</span>
                  </div>
                </label>
              </div>
            </div>

            {/* R18 Content Rating Panel */}
            <div className="bg-white p-5 rounded-2xl border border-zinc-200/80 shadow-2xs space-y-3.5 text-left">
              <h3 className="text-xs font-bold text-zinc-950 uppercase tracking-wider font-display flex items-center gap-1.5">
                <ShieldAlert className="h-4 w-4 text-rose-500 shrink-0" />
                受众分级过滤设置
              </h3>
              <p className="text-[11px] text-zinc-400 leading-normal">
                若文章包含成人（18+）或高敏感特定情节，请标记为 R18 级。
              </p>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsR18(false)}
                  className={`py-2 px-3 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                    !isR18
                      ? 'bg-indigo-50 border-indigo-200 text-indigo-700 font-bold'
                      : 'border-zinc-200 text-zinc-500 hover:bg-zinc-50'
                  }`}
                >
                  全年龄 (All Ages)
                </button>
                <button
                  type="button"
                  onClick={() => setIsR18(true)}
                  className={`py-2 px-3 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                    isR18
                      ? 'bg-rose-50 border-rose-200 text-rose-700 font-bold'
                      : 'border-zinc-200 text-zinc-500 hover:bg-zinc-50'
                  }`}
                >
                  R18 (限制级)
                </button>
              </div>
            </div>

            {/* Reading Level Access Gate */}
            <div className="bg-white p-5 rounded-2xl border border-zinc-200/80 shadow-2xs space-y-3.5 text-left">
              <h3 className="text-xs font-bold text-zinc-950 uppercase tracking-wider font-display flex items-center gap-1.5">
                <Award className="h-4 w-4 text-amber-500 shrink-0" />
                阅读权限与等级限制
              </h3>
              <select
                value={minLevel}
                onChange={(e) => setMinLevel(Number(e.target.value))}
                className="block w-full rounded-xl border border-zinc-200 bg-white p-2.5 text-xs text-zinc-700 focus:ring-1 focus:ring-indigo-500 font-bold focus:outline-none cursor-pointer"
              >
                <option value={1}>Lv.1 开放阅读 (所有注册用户)</option>
                <option value={2}>Lv.2 专属同好 (累计阅读达 5 分钟)</option>
                <option value={3}>Lv.3 资深同好 (累计阅读达 10 分钟)</option>
                <option value={4}>Lv.4 核心拥趸 (累计阅读达 15 分钟)</option>
                <option value={5}>Lv.5 真爱同人粉 (累计阅读达 20 分钟)</option>
                <option value={6}>Lv.6+ 黄金长老 (累计阅读达 25 分钟及以上)</option>
              </select>
            </div>
          </div>
        )}
      </div>

      {/* CUSTOM FLOATING RIGHT-CLICK CONTEXT MENU FOR EDITOR */}
      <AnimatePresence>
        {contextMenu.open && (
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.12 }}
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed z-[110] w-[236px] bg-white/95 backdrop-blur-md border border-zinc-200/90 rounded-2xl shadow-2xl p-1.5 text-left select-none"
          >
            <div className="px-2.5 py-1.5 border-b border-zinc-100 flex items-center justify-between text-[10px] font-bold text-zinc-400">
              <span>
                {contextMenu.selectedText.trim()
                  ? `已选中 ${contextMenu.selectedText.trim().length} 字`
                  : '写作快捷菜单'}
              </span>
              <span className="font-mono">写作助手</span>
            </div>

            {contextMenu.selectedText.trim() ? (
              <div className="py-1 border-b border-zinc-100 space-y-0.5">
                <button
                  type="button"
                  onClick={() => openSelectionPolishFromRange(contextMenu.selStart, contextMenu.selEnd)}
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold cursor-pointer transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                    交给 AI 润色选中词句
                  </span>
                </button>
                <div className="grid grid-cols-3 gap-1 px-1 pt-1">
                  {[
                    { label: '更自然', preset: '微调语序与用词，更加自然顺畅' },
                    { label: '重细节', preset: '增强神态、动作或氛围细节描写' },
                    { label: '更精炼', preset: '压缩冗余字句，更加凝练有力' },
                  ].map((q) => (
                    <button
                      key={q.label}
                      type="button"
                      onClick={() =>
                        openSelectionPolishFromRange(contextMenu.selStart, contextMenu.selEnd, q.preset)
                      }
                      className="py-1 rounded-lg bg-zinc-50 hover:bg-indigo-50 text-zinc-700 hover:text-indigo-700 text-[10px] font-semibold cursor-pointer"
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="px-2.5 py-1.5 border-b border-zinc-100 text-[10px] text-zinc-400">
                提示：拖选正文词句后再右键，即可调用 AI 润色选中部分。
              </div>
            )}

            {/* Formatting actions */}
            <div className="py-1 border-b border-zinc-100 space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  setContextMenu((p) => ({ ...p, open: false }));
                  wrapSelection('**', '**', '加粗文字', { start: contextMenu.selStart, end: contextMenu.selEnd });
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
              >
                <Bold className="h-3.5 w-3.5 text-zinc-500" />
                <span>加粗 **文本**</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu((p) => ({ ...p, open: false }));
                  wrapSelection('「', '」', '对话内容', { start: contextMenu.selStart, end: contextMenu.selEnd });
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
              >
                <MessageSquareQuote className="h-3.5 w-3.5 text-zinc-500" />
                <span>加上对话引号「」</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu((p) => ({ ...p, open: false }));
                  prefixLineSelection('> ', { start: contextMenu.selStart, end: contextMenu.selEnd });
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
              >
                <Quote className="h-3.5 w-3.5 text-zinc-500" />
                <span>设为引用段落 &gt;</span>
              </button>
            </div>

            {/* Clipboard & general editor actions */}
            <div className="py-1 space-y-0.5">
              {contextMenu.selectedText && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      setContextMenu((p) => ({ ...p, open: false }));
                      try {
                        await navigator.clipboard.writeText(contextMenu.selectedText);
                        showToast('已复制选中内容', 'success');
                      } catch (_) {
                        showToast('浏览器未授予剪贴板权限，请使用快捷键 Ctrl/Cmd+C', 'info');
                      }
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5 text-zinc-500" />
                    <span>复制</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setContextMenu((p) => ({ ...p, open: false }));
                      try {
                        await navigator.clipboard.writeText(contextMenu.selectedText);
                        const next =
                          content.slice(0, contextMenu.selStart) + content.slice(contextMenu.selEnd);
                        applyContentChange(next, true);
                      } catch (_) {
                        showToast('浏览器未授予剪贴板权限，请使用快捷键 Ctrl/Cmd+X', 'info');
                      }
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
                  >
                    <Scissors className="h-3.5 w-3.5 text-zinc-500" />
                    <span>剪切</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={async () => {
                  const selStart = contextMenu.selStart;
                  const selEnd = contextMenu.selEnd;
                  setContextMenu((p) => ({ ...p, open: false }));
                  textareaRef.current?.focus();
                  if (!navigator.clipboard?.readText) {
                    showToast('当前浏览器不支持右键读取剪贴板，请按 Ctrl+V（Mac 为 Cmd+V）或长按编辑区粘贴', 'info');
                    return;
                  }
                  try {
                    const clip = await navigator.clipboard.readText();
                    if (clip) {
                      const next = content.slice(0, selStart) + clip + content.slice(selEnd);
                      applyContentChange(next, true);
                    } else {
                      showToast('剪贴板中暂无文本内容，可直接在编辑区按 Ctrl+V / Cmd+V 粘贴', 'info');
                    }
                  } catch (_) {
                    showToast('未授予剪贴板读取权限，请直接在编辑区按 Ctrl+V（Mac 为 Cmd+V）粘贴', 'info');
                  }
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
              >
                <ClipboardPaste className="h-3.5 w-3.5 text-zinc-500" />
                <span>粘贴文本</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu((p) => ({ ...p, open: false }));
                  if (textareaRef.current) {
                    textareaRef.current.focus();
                    textareaRef.current.setSelectionRange(0, content.length);
                    setEditorSelection({ start: 0, end: content.length, text: content });
                  }
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
              >
                <Check className="h-3.5 w-3.5 text-zinc-500" />
                <span>全选正文</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* AI SELECTED-WORD POLISH MODAL (AUTHOR DECIDES WHETHER TO ADOPT) */}
      <AnimatePresence>
        {aiSelectionModal.open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setAiSelectionModal((prev) => ({ ...prev, open: false }))}
            className="fixed inset-0 z-[115] bg-zinc-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ opacity: 0, y: 24, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.98 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-3xl sm:rounded-3xl max-w-2xl w-full border border-zinc-200/80 shadow-2xl flex flex-col max-h-[90dvh] overflow-hidden text-left"
            >
              <div className="px-5 py-4 border-b border-zinc-100 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <span className="p-2 rounded-xl bg-indigo-50 text-indigo-600">
                    <Sparkles className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm sm:text-base font-bold text-zinc-900 font-display">AI 词句润色建议</h3>
                    <p className="text-[11px] text-zinc-500">
                      已通读全文（{wordCount} 字）与上下文语境，是否采用由您决定
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAiSelectionModal((prev) => ({ ...prev, open: false }))}
                  className="p-2 rounded-full hover:bg-zinc-100 text-zinc-500 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {/* Original snippet with context preview */}
                <div className="p-3.5 rounded-2xl bg-zinc-50 border border-zinc-200/80 space-y-1.5">
                  <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">选中原文与前后文语境</span>
                  <p className="text-xs sm:text-sm text-zinc-500 leading-relaxed break-words">
                    {aiSelectionModal.beforeContext.slice(-45) && (
                      <span>…{aiSelectionModal.beforeContext.slice(-45)}</span>
                    )}
                    <mark className="mx-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-zinc-900 font-bold">
                      {aiSelectionModal.originalText}
                    </mark>
                    {aiSelectionModal.afterContext.slice(0, 45) && (
                      <span>{aiSelectionModal.afterContext.slice(0, 45)}…</span>
                    )}
                  </p>
                </div>

                {/* Author refinement preference */}
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      '贴近原意、更自然顺畅',
                      '增强画面与动作质感',
                      '富有诗意与情绪余韵',
                      '更加简练利落',
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={aiSelectionModal.loading}
                        onClick={() =>
                          requestSelectionPolish({
                            start: aiSelectionModal.start,
                            end: aiSelectionModal.end,
                            originalText: aiSelectionModal.originalText,
                            beforeContext: aiSelectionModal.beforeContext,
                            afterContext: aiSelectionModal.afterContext,
                            direction: preset,
                          })
                        }
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                          aiSelectionModal.direction === preset
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={aiSelectionModal.direction}
                      onChange={(e) => setAiSelectionModal((prev) => ({ ...prev, direction: e.target.value }))}
                      placeholder="可选：输入您的润色要求（例如：偏古风、带压迫感、口语化一点...）"
                      className="flex-1 rounded-xl border border-zinc-200 px-3 py-2 text-xs text-zinc-800 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                    />
                    <button
                      type="button"
                      disabled={aiSelectionModal.loading}
                      onClick={() =>
                        requestSelectionPolish({
                          start: aiSelectionModal.start,
                          end: aiSelectionModal.end,
                          originalText: aiSelectionModal.originalText,
                          beforeContext: aiSelectionModal.beforeContext,
                          afterContext: aiSelectionModal.afterContext,
                          direction: aiSelectionModal.direction,
                        })
                      }
                      className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${aiSelectionModal.loading ? 'animate-spin' : ''}`} />
                      重新润色
                    </button>
                  </div>
                </div>

                {aiSelectionModal.loading && (
                  <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-zinc-500">
                    <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
                    <span>正在通读整篇文章并推敲用词...</span>
                  </div>
                )}

                {aiSelectionModal.error && !aiSelectionModal.loading && (
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center justify-between gap-2">
                    <span>{aiSelectionModal.error}</span>
                    <button
                      type="button"
                      onClick={() =>
                        requestSelectionPolish({
                          start: aiSelectionModal.start,
                          end: aiSelectionModal.end,
                          originalText: aiSelectionModal.originalText,
                          beforeContext: aiSelectionModal.beforeContext,
                          afterContext: aiSelectionModal.afterContext,
                          direction: aiSelectionModal.direction,
                        })
                      }
                      className="px-3 py-1 bg-white border border-rose-200 rounded-lg font-bold text-rose-700 cursor-pointer shrink-0"
                    >
                      重试
                    </button>
                  </div>
                )}

                {!aiSelectionModal.loading && !aiSelectionModal.error && aiSelectionModal.suggestions.length > 0 && (
                  <div className="space-y-3">
                    {aiSelectionModal.suggestions.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-4 rounded-2xl border border-zinc-200 hover:border-indigo-300 bg-white transition-all space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-100">
                            方案 {idx + 1} · {item.styleTag}
                          </span>
                          <button
                            type="button"
                            onClick={() => applySelectionSuggestion(item.replacement)}
                            className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer transition-colors"
                          >
                            <Check className="h-3.5 w-3.5" />
                            采用并替换原文
                          </button>
                        </div>
                        <p className="text-sm font-medium text-zinc-900 leading-relaxed bg-indigo-50/35 px-3 py-2 rounded-xl border border-indigo-100/60">
                          {item.replacement}
                        </p>
                        <p className="text-xs text-zinc-500 leading-relaxed">{item.reason}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 border-t border-zinc-100 bg-zinc-50/70 flex items-center justify-between gap-3 shrink-0 pb-safe">
                <span className="text-[11px] text-zinc-500">替换后仍可通过编辑工具栏「撤销」一键还原</span>
                <button
                  type="button"
                  onClick={() => setAiSelectionModal((prev) => ({ ...prev, open: false }))}
                  className="px-4 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-xs font-bold text-zinc-700 cursor-pointer"
                >
                  保留原文，暂不替换
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Rebuilt Image Cropper Modal for Cover or Any Gallery Image */}
      <AnimatePresence>
        {croppingTarget && (
          <ImageCropper
            imageSrc={croppingTarget.url}
            title={croppingTarget.mode === 'cover' ? '裁切文章封面图' : '裁切文章配图'}
            defaultAspectRatio={croppingTarget.mode === 'cover' ? '16:9' : 'free'}
            maxOutputDim={1600}
            onCropComplete={async (croppedBase64) => {
              const target = croppingTarget;
              setCroppingTarget(null);
              setIsUploadingCroppedImage(true);
              showToast('正在将裁切后的图片上传至云端...', 'info');

              try {
                const uploaded = await uploadImageToCloudinary(croppedBase64, {
                  scene: target.mode === 'cover' ? 'cover' : 'post',
                  filename: `${target.mode}_${currentPostIdRef.current}_${Date.now()}`,
                  maxDimension: 1600,
                });
                const nextUrl = uploaded.secureUrl;

                if (target.mode === 'cover') {
                  setCoverImage(nextUrl);
                  showToast('封面图片已裁切并上传同步', 'success');
                } else if (typeof target.index === 'number') {
                  const oldUrl = images[target.index];
                  setImages((prev) => prev.map((item, i) => (i === target.index ? nextUrl : item)));
                  if (coverImage === oldUrl) {
                    setCoverImage(nextUrl);
                  }
                  if (oldUrl && content.includes(oldUrl)) {
                    applyContentChange(content.split(oldUrl).join(nextUrl), true);
                  }
                  showToast('配图裁切完成并已上传同步', 'success');
                }
              } catch (err: any) {
                showToast(err?.message || '裁切图片上传失败，请稍后重试', 'error');
              } finally {
                setIsUploadingCroppedImage(false);
              }
            }}
            onCancel={() => {
              setCroppingTarget(null);
            }}
          />
        )}
      </AnimatePresence>

      {/* Tag Selector Modal */}
      <AnimatePresence>
        {showTagModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowTagModal(false)}
            className="fixed inset-0 bg-zinc-950/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 z-50"
          >
            <motion.div
              initial={{ opacity: 0, y: 24, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.98 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-t-3xl sm:rounded-3xl max-w-2xl w-full border border-zinc-100 shadow-2xl flex flex-col h-[88dvh] sm:h-[85dvh] max-h-[680px] overflow-hidden text-left"
            >
              <div className="p-5 sm:p-6 border-b border-zinc-100 flex items-start justify-between shrink-0">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="p-1.5 bg-indigo-50 text-indigo-600 rounded-xl">
                      <Tag className="h-5 w-5" />
                    </span>
                    <h3 className="text-base font-bold text-zinc-900 font-display">选择文章标签分类</h3>
                  </div>
                  <p className="text-xs text-zinc-400 mt-1">
                    请选择 <span className="font-bold text-indigo-600">至少 3 个标签（无上限）</span>，有助于精准推荐。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTagModal(false)}
                  className="p-1.5 rounded-full hover:bg-zinc-100 text-zinc-400 hover:text-zinc-600 transition-colors cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="px-5 sm:px-6 py-3.5 bg-zinc-50/50 border-b border-zinc-100 space-y-3 shrink-0">
                <div className="relative">
                  <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
                  <input
                    type="text"
                    placeholder="搜索标签（例如：师徒、微肉、古代、甜...）"
                    value={tagSearchQuery}
                    onChange={(e) => setTagSearchQuery(e.target.value)}
                    className="block w-full rounded-2xl border border-zinc-200 pl-10 pr-4 py-2.5 text-xs text-zinc-800 bg-white placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-100/50 focus:border-indigo-300 transition-all font-medium"
                  />
                  {tagSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setTagSearchQuery('')}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 p-0.5 rounded-md hover:bg-zinc-100 text-zinc-400 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {!tagSearchQuery && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                    {['全部', ...Object.keys(TAG_CATEGORIES)].map((category) => (
                      <button
                        key={category}
                        type="button"
                        onClick={() => setActiveTagTab(category)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all shrink-0 cursor-pointer ${
                          activeTagTab === category
                            ? 'bg-indigo-600 text-white shadow-xs'
                            : 'bg-white border border-zinc-200 text-zinc-600 hover:bg-zinc-100'
                        }`}
                      >
                        {category}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
                {tagSearchQuery ? (
                  <div className="space-y-3">
                    <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">
                      搜索结果 ({AVAILABLE_TAGS.filter((tag) => tag.includes(tagSearchQuery)).length} 个标签)
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {AVAILABLE_TAGS.filter((tag) => tag.includes(tagSearchQuery)).map((tag) => {
                        const isSelected = selectedTags.includes(tag);
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => toggleTag(tag)}
                            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all border flex items-center gap-1.5 cursor-pointer ${
                              isSelected
                                ? 'bg-indigo-600 border-indigo-700 text-white shadow-xs'
                                : 'bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-50'
                            }`}
                          >
                            {tag}
                            {isSelected && <Check className="h-3.5 w-3.5 text-indigo-200" />}
                          </button>
                        );
                      })}
                      {AVAILABLE_TAGS.filter((tag) => tag.includes(tagSearchQuery)).length === 0 && (
                        <p className="text-xs text-zinc-400 italic py-4 w-full text-center">
                          没有找到匹配「{tagSearchQuery}」的标签，换个词试试吧
                        </p>
                      )}
                    </div>
                  </div>
                ) : (
                  Object.entries(TAG_CATEGORIES)
                    .filter(([categoryName]) => activeTagTab === '全部' || activeTagTab === categoryName)
                    .map(([categoryName, tags]) => (
                      <div key={categoryName} className="space-y-2.5">
                        <span className="inline-flex items-center text-[10px] font-bold text-indigo-600 bg-indigo-50/80 px-2 py-0.5 rounded">
                          {categoryName}
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {tags.map((tag) => {
                            const isSelected = selectedTags.includes(tag);
                            return (
                              <button
                                key={tag}
                                type="button"
                                onClick={() => toggleTag(tag)}
                                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all border flex items-center gap-1.5 cursor-pointer ${
                                  isSelected
                                    ? 'bg-indigo-600 border-indigo-700 text-white shadow-xs'
                                    : 'bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-50'
                                }`}
                              >
                                {tag}
                                {isSelected && <Check className="h-3.5 w-3.5 text-indigo-200" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))
                )}
              </div>

              <div className="p-5 sm:p-6 border-t border-zinc-100 bg-zinc-50/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 shrink-0 pb-safe">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-zinc-500 font-semibold">当前已选择:</span>
                    <span className={`text-xs font-bold ${selectedTags.length >= 3 ? 'text-emerald-600' : 'text-rose-500'}`}>
                      {selectedTags.length} 个标签 {selectedTags.length < 3 ? '(最少 3 个)' : '(已满足要求)'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1 max-w-md">
                    {selectedTags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center text-[10px] font-bold bg-indigo-50 text-indigo-600 px-1.5 py-0.5 rounded-md border border-indigo-100/50"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSelectedTags([])}
                    className="px-4 py-2 border border-zinc-200 hover:bg-zinc-100 text-zinc-600 rounded-xl text-xs font-semibold transition-all cursor-pointer"
                  >
                    清空已选
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowTagModal(false)}
                    className={`px-5 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      selectedTags.length >= 3
                        ? 'bg-indigo-600 text-white hover:bg-indigo-700 shadow-sm'
                        : 'bg-indigo-600/70 text-white hover:bg-indigo-600'
                    }`}
                  >
                    确认并应用 ({selectedTags.length}个)
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
