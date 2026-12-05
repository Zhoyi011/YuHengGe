import React, { useState, useEffect, useRef, useMemo } from 'react';
import * as supabaseDb from '../lib/supabaseDb';
import { Post, AppUser, Comment, CommentReply, ShortReview, AuthorQuestion } from '../types';
import MarkdownRenderer from './MarkdownRenderer';
import SeriesDirectory from './SeriesDirectory';
import ShareCardModal from './ShareCardModal';
import { bufferReadingMinute, flushReadingTime, calculateReaderLevel } from '../utils/readingTime';
import {
  getCachedAuthorPosts,
  getCachedAuthorProfile,
  getCachedHistoryProgress,
  getCachedIsFollowing,
  getCachedPostBookmarkState,
  getCachedPostByIdFresh,
  getCachedPostComments,
  getCachedPostQuestions,
  getCachedPostReviews,
  getCachedPublishedPostsPool,
  getCachedR18AuthorIds,
  getCachedR18AuthorIdsSync,
  getCachedReadingMinutes,
  getCachedSeriesChapters,
  getCachedUserHistory,
  hasCountedPostView,
  invalidateHomePostsCache,
  isQuotaPaused,
  isRateLimitOrTransientError,
  markPostHistoryTouched,
  markPostViewCounted,
  markQuotaPaused,
  removeCachedPost,
  removeCachedUserBookmark,
  setCachedHistoryProgress,
  setCachedPostComments,
  setCachedPostQuestions,
  setCachedPostReviews,
  shouldTouchPostHistory,
  updateCachedFollowStatus,
  upsertCachedPost,
  upsertCachedUserBookmark,
  upsertCachedUserHistory,
} from '../utils/dataCache';
import { ArrowLeft, Heart, Calendar, User, Trash2, Edit, Loader2, Sparkles, AlertTriangle, CheckCircle, X, Copy, UserPlus, UserCheck, MessageSquare, Bookmark as BookmarkIcon, Check, AlertCircle, ChevronDown, Download, Star, BookOpen, Wifi, WifiOff, Smartphone, Cloud, Play, Pause, Square, Volume2, Headphones, Settings, ChevronRight, ChevronLeft, Award, ShieldAlert, Lock } from 'lucide-react';
import ImageWrapper, { isSaveDataEnabled } from './ImageWrapper';
import { safeLocalStorage } from '../utils/safeStorage';
import { DEFAULT_AVATAR_FALLBACK_URL, getDisplayImageUrl } from '../utils/cloudinary';
import { getDriveAccessToken, connectGoogleDrive, searchOrCreateFolder, backupPostToDrive } from '../utils/googleDrive';
import {
  buildPostShareUrl,
  isCloudBackendConfigured as checkCloudBackendConfigured,
  postApiJson,
} from '../utils/apiClient';
import { copyTextToClipboard } from '../utils/clipboard';
import { motion, AnimatePresence } from 'motion/react';
import { useR18Privacy } from '../utils/r18Privacy';
import { useOverlayBackHandler } from '../utils/backNavigation';
import {
  getAuthorTagMeta,
  isMinorFromBirthday,
  isR18AuthorTag,
  isR18FilterEnabledForUser,
} from '../utils/ageCompliance';
import { AuthorNoteCard } from './AuthorNoteCard';

interface PostDetailProps {
  postId: string;
  user: AppUser | null;
  onNavigate: (route: string) => void;
  onEditPost: (postId: string) => void;
  onBack: () => void;
  onSelectPost?: (postId: string) => void;
  onStartChat?: (authorId: string) => void;
  onSelectAuthor?: (authorId: string) => void;
  isFocusMode?: boolean;
  onToggleFocusMode?: (focused: boolean) => void;
  onPostLoaded?: (postMeta: { id: string; isR18?: boolean } | null) => void;
}

export default function PostDetail({ postId, user, onNavigate, onEditPost, onBack, onSelectPost, onStartChat, onSelectAuthor, isFocusMode = false, onToggleFocusMode, onPostLoaded }: PostDetailProps) {
  const [post, setPost] = useState<Post | null>(null);
  const [postAuthorProfile, setPostAuthorProfile] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [totalReadingMinutes, setTotalReadingMinutes] = useState(0);

  useEffect(() => {
    const authorId = post?.authorId;
    if (!authorId) {
      setPostAuthorProfile(null);
      return;
    }
    let cancelled = false;
    getCachedAuthorProfile(authorId)
      .then((profile) => {
        if (!cancelled) {
          setPostAuthorProfile(profile);
        }
      })
      .catch(() => {
        if (!cancelled) setPostAuthorProfile(null);
      });
    return () => {
      cancelled = true;
    };
  }, [post?.authorId]);

  // Fetch user reading time stats once per cache TTL (instead of permanent onSnapshot per post view)
  useEffect(() => {
    const uid = user?.uid;
    if (!uid) {
      setTotalReadingMinutes(0);
      return;
    }
    let cancelled = false;
    getCachedReadingMinutes(uid)
      .then((mins) => {
        if (!cancelled) {
          setTotalReadingMinutes(mins);
        }
      })
      .catch((error) => {
        console.warn("Failed fetching reading stats in PostDetail:", error);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  // --- Interaction Hub State ---
  const [activeTab, setActiveTab] = useState<'recommendations' | 'reviews' | 'qa' | 'comments'>('recommendations');
  const [authorMenuOpen, setAuthorMenuOpen] = useState(false);
  const articleRef = useRef<HTMLDivElement | null>(null);

  // --- Network Connection State ---
  const [isOnline, setIsOnline] = useState(() => typeof navigator !== 'undefined' ? navigator.onLine : true);

  // Monitor network status
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // --- Smart TTS Audio Reader State ---
  // --- Smart TTS Audio Reader State ---
  const [isTtsActive, setIsTtsActive] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [ttsParagraphs, setTtsParagraphs] = useState<string[]>([]);
  const [currentParagraphIndex, setCurrentParagraphIndex] = useState(0);
  const [selectedVoice, setSelectedVoice] = useState('Zephyr'); // Puck, Charon, Kore, Fenrir, Zephyr
  const [selectedToneStyle, setSelectedToneStyle] = useState('whispering'); // calm, warm, emotional, whispering
  const [enableGaspEnhancement, setEnableGaspEnhancement] = useState(true);
  const [audioLoading, setAudioLoading] = useState(false);
  const [showTtsSettings, setShowTtsSettings] = useState(false);
  const [forceLocalSpeech, setForceLocalSpeech] = useState(() => {
    const saved = safeLocalStorage.getItem('tts_force_local_speech');
    return saved === null ? true : saved === 'true';
  });
  const [isWebSpeechMode, setIsWebSpeechMode] = useState(() => {
    const saved = safeLocalStorage.getItem('tts_force_local_speech');
    const forceLocal = saved === null ? true : saved === 'true';
    const offline = typeof navigator !== 'undefined' ? !navigator.onLine : false;
    return forceLocal || offline;
  });

  // --- Native Web Speech API Customization States ---
  const [localVoices, setLocalVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voicesChecked, setVoicesChecked] = useState(false);
  const [selectedLocalVoiceURI, setSelectedLocalVoiceURI] = useState<string>(() => {
    return safeLocalStorage.getItem('tts_local_voice_uri') || '';
  });
  const [speechRate, setSpeechRate] = useState<number>(() => {
    const saved = safeLocalStorage.getItem('tts_speech_rate');
    return saved ? parseFloat(saved) : 1.0;
  });
  const [speechPitch, setSpeechPitch] = useState<number>(() => {
    const saved = safeLocalStorage.getItem('tts_speech_pitch');
    return saved ? parseFloat(saved) : 1.0;
  });

  const audioContextRef = React.useRef<AudioContext | null>(null);
  const currentSourceRef = React.useRef<AudioBufferSourceNode | null>(null);
  const prefetchedAudioRef = React.useRef<Record<number, { audio: string; cleanedText: string }>>({});
  const currentUtteranceRef = React.useRef<SpeechSynthesisUtterance | null>(null);
  const ttsSessionRef = React.useRef<number>(0);
  const ttsTimersRef = React.useRef<Set<number>>(new Set());
  const toastTimerRef = React.useRef<number | null>(null);
  const isWebSpeechModeRef = React.useRef<boolean>(isWebSpeechMode);

  useEffect(() => {
    isWebSpeechModeRef.current = isWebSpeechMode;
  }, [isWebSpeechMode]);

  // Sync offline and forced speech mode changes
  useEffect(() => {
    const nextMode = !isOnline || forceLocalSpeech;
    isWebSpeechModeRef.current = nextMode;
    setIsWebSpeechMode(nextMode);
  }, [isOnline, forceLocalSpeech]);

  useEffect(() => {
    safeLocalStorage.setItem('tts_force_local_speech', forceLocalSpeech ? 'true' : 'false');
  }, [forceLocalSpeech]);

  // Fetch local system voices for native Web Speech API
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setVoicesChecked(true);
      return;
    }

    const loadVoices = () => {
      const voices = window.speechSynthesis.getVoices();
      const zhVoices = voices.filter(v => v.lang.includes('zh') || v.lang.includes('ZH'));
      const list = zhVoices.length > 0 ? zhVoices : voices;
      setLocalVoices(list);
      setVoicesChecked(true);

      // Auto-select voice URI if not set
      if (voices.length > 0) {
        const savedURI = safeLocalStorage.getItem('tts_local_voice_uri');
        if (savedURI && voices.some(v => v.voiceURI === savedURI)) {
          setSelectedLocalVoiceURI(savedURI);
        } else {
          const defaultZh = voices.find(v => v.lang.includes('zh') || v.lang.includes('ZH'));
          if (defaultZh) {
            setSelectedLocalVoiceURI(defaultZh.voiceURI);
          } else {
            setSelectedLocalVoiceURI(voices[0].voiceURI);
          }
        }
      }
    };

    loadVoices();
    const retryTimer = window.setTimeout(loadVoices, 350);
    if ('onvoiceschanged' in window.speechSynthesis) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }

    return () => {
      window.clearTimeout(retryTimer);
      if ('onvoiceschanged' in window.speechSynthesis) {
        window.speechSynthesis.onvoiceschanged = null;
      }
    };
  }, []);

  // Sync native settings to local storage
  useEffect(() => {
    if (selectedLocalVoiceURI) {
      safeLocalStorage.setItem('tts_local_voice_uri', selectedLocalVoiceURI);
    }
  }, [selectedLocalVoiceURI]);

  useEffect(() => {
    safeLocalStorage.setItem('tts_speech_rate', speechRate.toString());
  }, [speechRate]);

  useEffect(() => {
    safeLocalStorage.setItem('tts_speech_pitch', speechPitch.toString());
  }, [speechPitch]);

  // Active reading time tracker (buffers locally every 60s, flushes every 5 mins or on hide/unmount)
  useEffect(() => {
    const uid = user?.uid;
    const uname = user?.username || '';
    if (!uid || !postId) return;

    const interval = setInterval(() => {
      setTotalReadingMinutes((prev) => prev + 1);
      bufferReadingMinute(uid, uname, 1)
        .catch(err => console.warn("Failed buffering reading minute:", err));
    }, 60000);

    const handleVisibilityOrHide = () => {
      if (document.visibilityState === 'hidden') {
        void flushReadingTime(uid, uname);
      }
    };

    const handlePageHide = () => {
      void flushReadingTime(uid, uname);
    };

    document.addEventListener('visibilitychange', handleVisibilityOrHide);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityOrHide);
      window.removeEventListener('pagehide', handlePageHide);
      void flushReadingTime(uid, uname);
    };
  }, [user?.uid, postId]);

  // Reset prefetched audio when settings change
  useEffect(() => {
    prefetchedAudioRef.current = {};
  }, [selectedVoice, selectedToneStyle, enableGaspEnhancement]);

  // Parse paragraphs once post content changes
  useEffect(() => {
    if (post && post.content) {
      const splitContentIntoParagraphs = (content: string): string[] => {
        if (!content) return [];
        const rawParagraphs = content.split(/\n\n+/);
        const processed: string[] = [];
        for (const p of rawParagraphs) {
          const trimmed = p.trim();
          if (!trimmed) continue;
          // Skip image, link, or reference blocks
          if (trimmed.startsWith('![') || (trimmed.startsWith('[') && trimmed.endsWith(')'))) {
            continue;
          }
          // Clean header prefixes
          const clean = trimmed.replace(/^#+\s+/, '').trim();
          if (clean) {
            processed.push(clean);
          }
        }
        return processed;
      };
      setTtsParagraphs(splitContentIntoParagraphs(post.content));
    } else {
      setTtsParagraphs([]);
    }
    // Stop playing if post changes
    handleStopTts();
  }, [post?.content]);

  const clearTtsTimers = () => {
    ttsTimersRef.current.forEach((id) => {
      window.clearTimeout(id);
      window.clearInterval(id);
    });
    ttsTimersRef.current.clear();
  };

  const scheduleTtsTimeout = (fn: () => void, ms: number): number => {
    const id = window.setTimeout(() => {
      ttsTimersRef.current.delete(id);
      fn();
    }, ms);
    ttsTimersRef.current.add(id);
    return id;
  };

  const scheduleTtsInterval = (fn: () => void, ms: number): number => {
    const id = window.setInterval(fn, ms);
    ttsTimersRef.current.add(id);
    return id;
  };

  const showTtsToast = (type: 'success' | 'error', text: string, duration = 4000) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastMessage({ type, text });
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, duration);
  };

  const isCloudBackendConfigured = () => checkCloudBackendConfigured();

  const splitSpeechChunks = (raw: string, maxLen = 140): string[] => {
    const cleaned = raw.replace(/[#*`_~[\]()]/g, '').trim();
    if (!cleaned) return [];
    if (cleaned.length <= maxLen) return [cleaned];

    const sentences = cleaned
      .split(/(?<=[。！？；!?;…\n])/)
      .map((s) => s.trim())
      .filter(Boolean);

    const chunks: string[] = [];
    let buffer = '';
    for (const sentence of sentences) {
      if (sentence.length > maxLen) {
        if (buffer) {
          chunks.push(buffer);
          buffer = '';
        }
        for (let i = 0; i < sentence.length; i += maxLen) {
          chunks.push(sentence.slice(i, i + maxLen));
        }
        continue;
      }
      if ((buffer + sentence).length > maxLen) {
        if (buffer) chunks.push(buffer);
        buffer = sentence;
      } else {
        buffer += sentence;
      }
    }
    if (buffer) chunks.push(buffer);
    return chunks.length > 0 ? chunks : [cleaned];
  };

  const stopActiveSpeechAndAudio = () => {
    ttsSessionRef.current += 1;
    clearTtsTimers();
    currentUtteranceRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch (e) {}
    }
    if (currentSourceRef.current) {
      try {
        currentSourceRef.current.onended = null;
        currentSourceRef.current.stop();
      } catch (e) {}
      currentSourceRef.current = null;
    }
  };

  // Clean up Web Audio & speech timers on unmount
  useEffect(() => {
    return () => {
      stopActiveSpeechAndAudio();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (audioContextRef.current) {
        try {
          audioContextRef.current.close();
        } catch (e) {}
      }
    };
  }, []);

  const prefetchParagraph = async (index: number) => {
    if (index < 0 || index >= ttsParagraphs.length) return;
    if (prefetchedAudioRef.current[index]) return;
    if (isWebSpeechModeRef.current) return;
    if (!isOnline || !isCloudBackendConfigured()) return;
    if (isSaveDataEnabled()) return;

    try {
      const data = await postApiJson<{ audio?: string; cleanedText?: string }>(
        '/api/tts/generate',
        {
          text: ttsParagraphs[index],
          voice: selectedVoice,
          toneStyle: selectedToneStyle,
          enableGaspEnhancement: enableGaspEnhancement
        },
        { fallbackError: '语音预加载失败' }
      );
      if (data?.audio) {
        prefetchedAudioRef.current[index] = {
          audio: data.audio,
          cleanedText: data.cleanedText || ttsParagraphs[index]
        };
      }
    } catch (e) {
      console.warn("Background prefetch failed for index:", index, e);
    }
  };

  const handleLocalSpeechFallbackOrStop = (paragraphIndex: number, sessionId: number, reason?: string) => {
    if (ttsSessionRef.current !== sessionId) return;
    clearTtsTimers();
    currentUtteranceRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch (e) {}
    }

    if (isOnline && isCloudBackendConfigured()) {
      isWebSpeechModeRef.current = false;
      setForceLocalSpeech(false);
      setIsWebSpeechMode(false);
      showTtsToast('success', reason || '本地语音引擎当前不可用，已为您切换至云端 AI 朗读。', 3500);
      playCloudParagraph(paragraphIndex, sessionId);
      return;
    }

    setAudioLoading(false);
    setIsPlaying(false);
    if (!isOnline) {
      showTtsToast(
        'error',
        '当前处于离线状态且设备暂无可用本地语音包，暂无法朗读；联网后可使用云端 AI 朗读。',
        4500
      );
    } else {
      showTtsToast(
        'error',
        '当前设备暂无可用的本地语音引擎，且未配置云端语音服务地址，暂无法启动朗读。',
        4500
      );
    }
  };

  const speakLocalParagraph = (
    paragraphIndex: number,
    text: string,
    sessionId: number,
    onEndCallback: () => void
  ) => {
    if (ttsSessionRef.current !== sessionId) return;

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      handleLocalSpeechFallbackOrStop(
        paragraphIndex,
        sessionId,
        '当前运行环境不支持系统本地语音，已切换至云端 AI 朗读。'
      );
      return;
    }

    currentUtteranceRef.current = null;
    window.speechSynthesis.cancel();

    const chunks = splitSpeechChunks(text);
    if (chunks.length === 0) {
      onEndCallback();
      return;
    }

    const resolveVoicesAndSpeak = (waitedForVoices = false) => {
      if (ttsSessionRef.current !== sessionId) return;
      const voices = window.speechSynthesis.getVoices();

      if (voices.length === 0 && !waitedForVoices) {
        scheduleTtsTimeout(() => resolveVoicesAndSpeak(true), 300);
        return;
      }

      const localVoice = voices.find(v => v.voiceURI === selectedLocalVoiceURI);
      const zhVoice = voices.find(v => v.lang.includes('zh') || v.lang.includes('ZH'));
      const chosenVoice = localVoice || zhVoice || voices[0] || null;

      let chunkIdx = 0;

      const speakNextChunk = () => {
        if (ttsSessionRef.current !== sessionId) return;
        if (chunkIdx >= chunks.length) {
          clearTtsTimers();
          onEndCallback();
          return;
        }

        const chunkText = chunks[chunkIdx];
        const utterance = new SpeechSynthesisUtterance(chunkText);
        utterance.lang = chosenVoice?.lang || 'zh-CN';
        utterance.rate = speechRate;
        utterance.pitch = speechPitch;
        if (chosenVoice) {
          utterance.voice = chosenVoice;
        }

        let started = false;
        let settled = false;
        let startupTimerId: number | null = null;
        let completionTimerId: number | null = null;
        let keepAliveId: number | null = null;

        const clearChunkTimers = () => {
          if (startupTimerId !== null) {
            window.clearTimeout(startupTimerId);
            ttsTimersRef.current.delete(startupTimerId);
            startupTimerId = null;
          }
          if (completionTimerId !== null) {
            window.clearTimeout(completionTimerId);
            ttsTimersRef.current.delete(completionTimerId);
            completionTimerId = null;
          }
          if (keepAliveId !== null) {
            window.clearInterval(keepAliveId);
            ttsTimersRef.current.delete(keepAliveId);
            keepAliveId = null;
          }
        };

        const finishChunk = () => {
          if (settled || ttsSessionRef.current !== sessionId) return;
          settled = true;
          clearChunkTimers();
          if (currentUtteranceRef.current === utterance) {
            currentUtteranceRef.current = null;
          }
          chunkIdx += 1;
          speakNextChunk();
        };

        utterance.onstart = () => {
          if (settled || ttsSessionRef.current !== sessionId) return;
          started = true;
          if (startupTimerId !== null) {
            window.clearTimeout(startupTimerId);
            ttsTimersRef.current.delete(startupTimerId);
            startupTimerId = null;
          }

          // Guard against Chrome ~15s pause quirk and missed onend callback
          keepAliveId = scheduleTtsInterval(() => {
            if (ttsSessionRef.current !== sessionId || settled) return;
            if (window.speechSynthesis.paused) {
              try {
                window.speechSynthesis.resume();
              } catch {}
            }
          }, 8500);

          const rateSafe = Math.max(0.5, speechRate || 1);
          const expectedMs = Math.max(12000, Math.round((chunkText.length * 460) / rateSafe));
          completionTimerId = scheduleTtsTimeout(() => {
            if (settled || ttsSessionRef.current !== sessionId) return;
            if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
              finishChunk();
            }
          }, expectedMs);
        };

        utterance.onend = () => {
          if (currentUtteranceRef.current === utterance) {
            finishChunk();
          }
        };

        utterance.onerror = (e: SpeechSynthesisErrorEvent) => {
          if (settled || ttsSessionRef.current !== sessionId) return;
          const errCode = e?.error || '';
          if (errCode === 'interrupted' || errCode === 'canceled') {
            return;
          }
          settled = true;
          clearChunkTimers();
          console.warn("SpeechSynthesis error:", errCode, e);
          handleLocalSpeechFallbackOrStop(
            paragraphIndex,
            sessionId,
            '本地语音引擎播放异常，已为您切换至云端 AI 朗读。'
          );
        };

        // Startup watchdog: some environments have speechSynthesis object but no working voice engine
        startupTimerId = scheduleTtsTimeout(() => {
          if (settled || started || ttsSessionRef.current !== sessionId) return;
          if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
            settled = true;
            clearChunkTimers();
            handleLocalSpeechFallbackOrStop(
              paragraphIndex,
              sessionId,
              voices.length === 0
                ? '当前设备未检测到可用本地语音包，已为您切换至云端 AI 朗读。'
                : '本地语音引擎响应超时，已为您切换至云端 AI 朗读。'
            );
          }
        }, voices.length === 0 ? 1200 : 2400);

        currentUtteranceRef.current = utterance;
        try {
          window.speechSynthesis.speak(utterance);
        } catch (err) {
          settled = true;
          clearChunkTimers();
          handleLocalSpeechFallbackOrStop(paragraphIndex, sessionId);
        }
      };

      speakNextChunk();
    };

    resolveVoicesAndSpeak(false);
  };

  const playCloudParagraph = async (index: number, sessionId: number) => {
    if (ttsSessionRef.current !== sessionId) return;

    if (!isOnline) {
      const hasLocalVoices =
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        window.speechSynthesis.getVoices().length > 0;
      if (hasLocalVoices) {
        isWebSpeechModeRef.current = true;
        setForceLocalSpeech(true);
        setIsWebSpeechMode(true);
        showTtsToast('success', '当前处于离线状态，已为您切换至系统本地朗读。', 3500);
        speakLocalParagraph(index, ttsParagraphs[index], sessionId, () => {
          playParagraph(index + 1, true, sessionId);
        });
        return;
      }
      setAudioLoading(false);
      setIsPlaying(false);
      showTtsToast('error', '当前处于离线状态，云端 AI 朗读需要联网后使用。', 4000);
      return;
    }

    if (!isCloudBackendConfigured()) {
      setAudioLoading(false);
      setIsPlaying(false);
      showTtsToast('error', '当前运行环境未配置云端语音服务地址，请改用系统本地朗读。', 4000);
      return;
    }

    setAudioLoading(true);

    if (currentSourceRef.current) {
      try {
        currentSourceRef.current.onended = null;
        currentSourceRef.current.stop();
      } catch (e) {}
      currentSourceRef.current = null;
    }

    try {
      let audioBase64 = "";

      if (prefetchedAudioRef.current[index]) {
        audioBase64 = prefetchedAudioRef.current[index].audio;
      } else {
        const data = await postApiJson<{ audio?: string; cleanedText?: string }>(
          '/api/tts/generate',
          {
            text: ttsParagraphs[index],
            voice: selectedVoice,
            toneStyle: selectedToneStyle,
            enableGaspEnhancement: enableGaspEnhancement
          },
          { fallbackError: '语音合成请求失败，请稍后重试。' }
        );
        if (ttsSessionRef.current !== sessionId) return;
        if (!data?.audio) throw new Error('语音合成未返回音频数据');
        audioBase64 = data.audio;
      }

      if (ttsSessionRef.current !== sessionId) return;

      if (!audioContextRef.current) {
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      }
      const ctx = audioContextRef.current;

      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      if (ttsSessionRef.current !== sessionId) return;

      const binary = window.atob(audioBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const hasRiffHeader =
        bytes.length > 44 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46;
      const pcmOffset = hasRiffHeader ? 44 : 0;
      const evenByteLength = (bytes.length - pcmOffset) & ~1;
      const int16Data = new Int16Array(bytes.buffer, pcmOffset, evenByteLength / 2);

      const buffer = ctx.createBuffer(1, int16Data.length, 24000);
      const channelData = buffer.getChannelData(0);
      for (let i = 0; i < int16Data.length; i++) {
        channelData[i] = int16Data[i] / 32768.0;
      }

      setAudioLoading(false);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);

      source.onended = () => {
        if (currentSourceRef.current === source && ttsSessionRef.current === sessionId) {
          currentSourceRef.current = null;
          playParagraph(index + 1, true, sessionId);
        }
      };

      currentSourceRef.current = source;
      source.start(0);

      prefetchParagraph(index + 1);
    } catch (err: any) {
      if (ttsSessionRef.current !== sessionId) return;
      console.error("Audio playback error:", err);
      setAudioLoading(false);
      setIsPlaying(false);
      showTtsToast(
        'error',
        err?.message || '云端 AI 朗读加载失败，请检查网络状态或切换为系统本地朗读。',
        4500
      );
    }
  };

  const playParagraph = async (index: number, startPlayingState: boolean = true, existingSessionId?: number) => {
    const sessionId = existingSessionId ?? ttsSessionRef.current;

    if (index < 0 || index >= ttsParagraphs.length) {
      stopActiveSpeechAndAudio();
      setAudioLoading(false);
      setIsPlaying(false);
      setCurrentParagraphIndex(0);
      showTtsToast('success', '🎉 全文已朗读完毕！', 3000);
      return;
    }

    setCurrentParagraphIndex(index);
    if (!startPlayingState) return;

    if (isWebSpeechModeRef.current) {
      setAudioLoading(false);
      speakLocalParagraph(index, ttsParagraphs[index], sessionId, () => {
        playParagraph(index + 1, true, sessionId);
      });
      return;
    }

    await playCloudParagraph(index, sessionId);
  };

  const handleStartTts = () => {
    if (ttsParagraphs.length === 0) {
      showTtsToast('error', '当前文章暂无可朗读的正文段落。', 3000);
      return;
    }
    stopActiveSpeechAndAudio();
    const sessionId = ttsSessionRef.current;
    setIsTtsActive(true);
    setIsPlaying(true);
    playParagraph(currentParagraphIndex, true, sessionId);
  };

  const handlePauseTts = () => {
    stopActiveSpeechAndAudio();
    setAudioLoading(false);
    setIsPlaying(false);
  };

  const handleResumeTts = () => {
    stopActiveSpeechAndAudio();
    const sessionId = ttsSessionRef.current;
    setIsPlaying(true);
    playParagraph(currentParagraphIndex, true, sessionId);
  };

  const handleStopTts = () => {
    stopActiveSpeechAndAudio();
    setAudioLoading(false);
    setIsPlaying(false);
    setIsTtsActive(false);
    setCurrentParagraphIndex(0);
    prefetchedAudioRef.current = {};
  };

  const handlePrevParagraph = () => {
    const nextIdx = Math.max(0, currentParagraphIndex - 1);
    setCurrentParagraphIndex(nextIdx);
    if (isPlaying) {
      stopActiveSpeechAndAudio();
      playParagraph(nextIdx, true, ttsSessionRef.current);
    }
  };

  const handleNextParagraph = () => {
    const nextIdx = Math.min(ttsParagraphs.length - 1, currentParagraphIndex + 1);
    setCurrentParagraphIndex(nextIdx);
    if (isPlaying) {
      stopActiveSpeechAndAudio();
      playParagraph(nextIdx, true, ttsSessionRef.current);
    }
  };
  const [liking, setLiking] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedTitle, setCopiedTitle] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const [isFollowing, setIsFollowing] = useState(false);
  const [followingLoading, setFollowingLoading] = useState(true);

  const [scrollProgress, setScrollProgress] = useState(0);

  const [isOfflineSaved, setIsOfflineSaved] = useState(false);
  const [backingUpToDrive, setBackingUpToDrive] = useState(false);
  const [showDriveAuthModal, setShowDriveAuthModal] = useState(false);

  // Check if post is saved for offline
  useEffect(() => {
    if (!postId) return;
    const offlineListStr = safeLocalStorage.getItem('offline_saved_posts');
    if (offlineListStr) {
      try {
        const list = JSON.parse(offlineListStr) as any[];
        setIsOfflineSaved(list.some(p => p.id === postId));
      } catch (e) {
        console.warn("Failed to parse offline list:", e);
      }
    } else {
      setIsOfflineSaved(false);
    }
  }, [postId]);

  const handleToggleOfflineSave = () => {
    if (!post) return;
    try {
      const offlineListStr = safeLocalStorage.getItem('offline_saved_posts');
      let list: any[] = [];
      if (offlineListStr) {
        list = JSON.parse(offlineListStr);
      }
      
      if (isOfflineSaved) {
        const updatedList = list.filter(p => p.id !== post.id);
        safeLocalStorage.setItem('offline_saved_posts', JSON.stringify(updatedList));
        safeLocalStorage.removeItem(`offline_post_${post.id}`);
        setIsOfflineSaved(false);
        setToastMessage({
          type: 'success',
          text: '已成功移除该文章的离线缓存。'
        });
      } else {
        if (!list.some(p => p.id === post.id)) {
          list.push({
            id: post.id,
            title: post.title,
            authorName: post.authorName,
            coverImage: post.coverImage || post.images?.[0] || '',
            isR18: post.isR18 || false,
            shortId: post.shortId || '',
            createdAt: post.createdAt,
            savedAt: new Date().toISOString()
          });
        }
        safeLocalStorage.setItem('offline_saved_posts', JSON.stringify(list));
        safeLocalStorage.setItem(`offline_post_${post.id}`, JSON.stringify(post));
        setIsOfflineSaved(true);
        setToastMessage({
          type: 'success',
          text: '文章已妥善缓存，您可以在「离线模式」下随时畅读！'
        });
      }
      setTimeout(() => setToastMessage(null), 3000);
    } catch (e) {
      console.error("Failed to toggle offline save:", e);
      setToastMessage({
        type: 'error',
        text: '保存至离线阅读失败，请检查浏览器存储空间。'
      });
      setTimeout(() => setToastMessage(null), 3000);
    }
  };

  const handleDownloadMarkdown = () => {
    if (!post) return;
    const element = document.createElement("a");
    const file = new Blob([post.content], { type: 'text/markdown;charset=utf-8' });
    element.href = URL.createObjectURL(file);
    element.download = `${post.title || 'post'}.md`;
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  };

  const handleDownloadTxt = () => {
    if (!post) return;
    const headerInfo = `=====================================\n《${post.title}》\n作者：${post.authorName}\n发布时间：${new Date(post.createdAt).toLocaleString()}\n6位专属短码：${post.shortId || '无'}\n=====================================\n\n`;
    // Clean markdown notation for clean TXT reading
    const cleanBody = post.content
      .replace(/!\[.*?\]\(.*?\)/g, '[插图]')
      .replace(/\[(.*?)\]\(.*?\)/g, '$1')
      .replace(/[#*`_~]/g, '');

    const fullTxtContent = headerInfo + cleanBody;
    const element = document.createElement("a");
    const file = new Blob([fullTxtContent], { type: 'text/plain;charset=utf-8' });
    element.href = URL.createObjectURL(file);
    element.download = `${post.title || 'post'}.txt`;
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
    setToastMessage({ type: 'success', text: '📄 已成功导出为纯文本 TXT 小说文件！' });
    setTimeout(() => setToastMessage(null), 3000);
  };

  const handleBackupToDrive = async (forceAuthPopup = false) => {
    if (!post || backingUpToDrive) return;
    
    if (!isOnline) {
      setToastMessage({
        type: 'error',
        text: '您当前处于离线状态，无法使用 Google Drive 备份，请连接网络后重试。'
      });
      setTimeout(() => setToastMessage(null), 3000);
      return;
    }

    let token = getDriveAccessToken();
    
    if (!token || forceAuthPopup) {
      setShowDriveAuthModal(true);
      return;
    }

    setBackingUpToDrive(true);
    try {
      const folderId = await searchOrCreateFolder(token);
      await backupPostToDrive(token, post, folderId);
      setToastMessage({
        type: 'success',
        text: `🎉 成功备份至 Google Drive！已保存在您的「欲衡阁专栏备份」文件夹中。`
      });
    } catch (err: any) {
      console.error('Drive backup failed:', err);
      if (err?.message?.includes('授权失效') || err?.status === 401) {
        setShowDriveAuthModal(true);
      } else {
        setToastMessage({
          type: 'error',
          text: `备份失败: ${err.message || err}`
        });
      }
    } finally {
      setBackingUpToDrive(false);
      setTimeout(() => setToastMessage(null), 4000);
    }
  };

  const [recommending, setRecommending] = useState(false);

  const handleToggleRecommend = async () => {
    if (!post || !user || user.role !== 'owner' || recommending) return;
    setRecommending(true);
    try {
      const currentlyRecommended = !!post.isRecommended;
      const isStillValid = currentlyRecommended && post.recommendedAt && (new Date().getTime() - new Date(post.recommendedAt).getTime() < 48 * 60 * 60 * 1000);
      
      const newRecommendedState = !isStillValid;
      const payload = {
        isRecommended: newRecommendedState,
        recommendedAt: newRecommendedState ? new Date().toISOString() : null,
      };
      
      await supabaseDb.updatePost(post.id, payload as any);
      const updatedPost = { ...post, ...payload };
      setPost(updatedPost);
      upsertCachedPost(updatedPost);
      setToastMessage({
        type: 'success',
        text: newRecommendedState ? '该作品已被站长亲自推荐，将在首页置顶展示48小时！' : '已取消站长推荐。',
      });
    } catch (err) {
      console.error('Error toggling recommendation:', err);
      setToastMessage({
        type: 'error',
        text: '更新推荐状态失败，请重试。'
      });
    } finally {
      setRecommending(false);
    }
  };

  // Expanded state for R18 content
  const isMinorLocked = isMinorFromBirthday(user?.birthday);
  const [isR18Expanded, setIsR18Expanded] = useState(false);
  const [showR18Warning, setShowR18Warning] = useState(false);
  const [dismissToday, setDismissToday] = useState(false);
  const [dismissPermanent, setDismissPermanent] = useState(false);
  const { safeModeEpoch } = useR18Privacy();

  useEffect(() => {
    if (isMinorLocked && post?.isR18) {
      setIsR18Expanded(false);
      setShowR18Warning(false);
    }
  }, [isMinorLocked, post?.isR18]);

  useEffect(() => {
    if (safeModeEpoch > 0 && post?.isR18) {
      setIsR18Expanded(false);
    }
  }, [safeModeEpoch, post?.isR18]);

  useEffect(() => {
    if (onPostLoaded) {
      onPostLoaded(post ? { id: post.id, isR18: Boolean(post.isR18) } : null);
    }
  }, [post?.id, post?.isR18, onPostLoaded]);

  useEffect(() => {
    return () => {
      onPostLoaded?.(null);
    };
  }, [onPostLoaded]);

  // Check if R18 warning is dismissed (today or permanently)
  const shouldShowR18Warning = () => {
    if (typeof window === 'undefined') return false;
    const permanent = safeLocalStorage.getItem('r18_warning_dismiss_permanent') === 'true';
    if (permanent) return false;
    
    const todayStr = new Date().toLocaleDateString();
    const dailyDismissDate = safeLocalStorage.getItem('r18_warning_dismiss_date');
    if (dailyDismissDate === todayStr) return false;
    
    return true;
  };

  // Bookmark / Bookshelf state
  const [bookmarkState, setBookmarkState] = useState<'none' | 'want' | 'reading' | 'read'>('none');

  // Comments state
  const [comments, setComments] = useState<Comment[]>([]);
  const [newCommentText, setNewCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [replyingCommentId, setReplyingCommentId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');

  // Report state
  const [showReportModal, setShowReportModal] = useState(false);
  const [showShareCardModal, setShowShareCardModal] = useState(false);
  const [reportReason, setReportReason] = useState('引战');
  const [reportDetails, setReportDetails] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);
  const [reasonDropdownOpen, setReasonDropdownOpen] = useState(false);

  useOverlayBackHandler(
    showDeleteModal,
    () => {
      if (!deleting) setShowDeleteModal(false);
    },
    { closeOnEscape: true }
  );
  useOverlayBackHandler(showDriveAuthModal, () => setShowDriveAuthModal(false), {
    closeOnEscape: true,
  });
  useOverlayBackHandler(
    showReportModal,
    () => {
      if (!submittingReport) setShowReportModal(false);
    },
    { closeOnEscape: true }
  );
  useOverlayBackHandler(showTtsSettings, () => setShowTtsSettings(false), { closeOnEscape: true });
  useOverlayBackHandler(authorMenuOpen, () => setAuthorMenuOpen(false), { closeOnEscape: true });
  useOverlayBackHandler(
    Boolean(showR18Warning && post?.isR18 && !isR18Expanded),
    () => onBack(),
    { closeOnEscape: false }
  );

  // Recommendations (raw pool cached once per post, R18 filtered synchronously in memory)
  const [recommendationPool, setRecommendationPool] = useState<Post[]>([]);
  const [r18AuthorIds, setR18AuthorIds] = useState<string[]>(() => getCachedR18AuthorIdsSync() || []);
  const [loadingRecommendations, setLoadingRecommendations] = useState(true);

  useEffect(() => {
    let cancelled = false;
    getCachedR18AuthorIds()
      .then((ids) => {
        if (!cancelled) setR18AuthorIds(ids);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [post?.id]);

  // Reader Short Reviews (读后感) states
  const [shortReviews, setShortReviews] = useState<ShortReview[]>([]);
  const [newReview, setNewReview] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);

  // Author Questions (问作者) states
  const [authorQuestions, setAuthorQuestions] = useState<AuthorQuestion[]>([]);
  const [newQuestion, setNewQuestion] = useState('');
  const [questionSubmitting, setQuestionSubmitting] = useState(false);
  const [answeringQuestionId, setAnsweringQuestionId] = useState<string | null>(null);
  const [newAnswer, setNewAnswer] = useState('');
  const [answerSubmitting, setAnswerSubmitting] = useState(false);

  // Author growth level state
  const [authorAllPosts, setAuthorAllPosts] = useState<Post[]>([]);

  // Series/连载 states
  const [seriesChapters, setSeriesChapters] = useState<Post[]>([]);
  const [userProgressMap, setUserProgressMap] = useState<Record<string, number>>({});

  // Fetch cached series chapters when post.seriesId is present
  useEffect(() => {
    if (!post?.seriesId) {
      setSeriesChapters([]);
      return;
    }

    let cancelled = false;
    getCachedSeriesChapters(post.seriesId)
      .then((docsList) => {
        if (!cancelled) setSeriesChapters(docsList);
      })
      .catch((err) => {
        console.error("Failed to fetch series chapters:", err);
      });

    return () => {
      cancelled = true;
    };
  }, [post?.seriesId]);

  // Fetch cached reading history to map series chapter progress (shared with Bookshelf)
  useEffect(() => {
    if (!user?.uid || !post?.seriesId) {
      setUserProgressMap({});
      return;
    }

    let cancelled = false;
    getCachedUserHistory(user.uid)
      .then((items) => {
        if (cancelled) return;
        const progMap: Record<string, number> = {};
        items.forEach((data) => {
          if (data.postId) {
            progMap[data.postId] = data.progress || 0;
          }
        });
        setUserProgressMap(progMap);
      })
      .catch((err) => {
        console.warn("Failed to fetch user reading progress for series:", err);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.uid, post?.seriesId]);

  // Monitor scroll progress
  useEffect(() => {
    if (loading || !post) return;

    const handleScroll = () => {
      const contentEl = document.getElementById('reading-content-body');
      const articleEl = articleRef.current;
      
      if (contentEl) {
        const rect = contentEl.getBoundingClientRect();
        const contentHeight = rect.height;
        const windowHeight = window.innerHeight;
        const absoluteTop = window.scrollY + rect.top;
        
        // We want the progress to be 100% when the bottom of the article text is scrolled into view (or slightly before).
        const totalScrollableDistance = contentHeight - (windowHeight * 0.85);
        const currentScrollPosition = window.scrollY - absoluteTop + (windowHeight * 0.15);

        if (totalScrollableDistance > 0) {
          const progress = (currentScrollPosition / totalScrollableDistance) * 100;
          setScrollProgress(Math.min(100, Math.max(0, progress)));
        } else {
          setScrollProgress(window.scrollY >= absoluteTop ? 100 : 0);
        }
      } else if (articleEl) {
        const rect = articleEl.getBoundingClientRect();
        const articleHeight = rect.height;
        const windowHeight = window.innerHeight;
        const absoluteTop = window.scrollY + rect.top;
        
        const totalScrollableDistance = articleHeight - windowHeight;
        const currentScrollPosition = window.scrollY - absoluteTop;

        if (totalScrollableDistance > 0) {
          const progress = (currentScrollPosition / totalScrollableDistance) * 100;
          setScrollProgress(Math.min(100, Math.max(0, progress)));
        } else {
          setScrollProgress(window.scrollY >= absoluteTop ? 100 : 0);
        }
      } else {
        const scrollHeight = document.documentElement.scrollHeight;
        const clientHeight = document.documentElement.clientHeight;
        const scrollTop = window.scrollY || document.documentElement.scrollTop;
        const totalHeight = scrollHeight - clientHeight;

        if (totalHeight > 0) {
          const progress = (scrollTop / totalHeight) * 100;
          setScrollProgress(Math.min(100, Math.max(0, progress)));
        } else {
          setScrollProgress(0);
        }
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();

    return () => {
      window.removeEventListener('scroll', handleScroll);
    };
  }, [loading, post?.id]);

  // Load post details via fresh cache (0 reads when coming from Home/AuthorProfile/Series)
  useEffect(() => {
    let cancelled = false;
    const fetchPost = async () => {
      setLoading(true);

      try {
        const loadedPost = await getCachedPostByIdFresh(postId, 3 * 60 * 1000);
        if (cancelled) return;

        if (loadedPost) {
          let currentShortId = loadedPost.shortId;
          if (!currentShortId) {
            currentShortId = Math.floor(100000 + Math.random() * 900000).toString();
            if (user && !isQuotaPaused()) {
              supabaseDb.updatePost(postId, { shortId: currentShortId }).catch((err) => {
                if (isRateLimitOrTransientError(err)) markQuotaPaused(false);
                else console.warn("Failed to update shortId:", err);
              });
            }
          }
          const fullPost: Post = {
            ...loadedPost,
            shortId: currentShortId,
          };
          upsertCachedPost(fullPost);
          setPost(fullPost);

          if (fullPost.isR18) {
            if (isMinorFromBirthday(user?.birthday)) {
              setShowR18Warning(false);
              setIsR18Expanded(false);
            } else {
              const warningNeeded = shouldShowR18Warning();
              if (warningNeeded) {
                setShowR18Warning(true);
                setIsR18Expanded(false);
              } else {
                setShowR18Warning(false);
                setIsR18Expanded(true);
              }
            }
          }

          try {
            const prettyPath = `/${encodeURIComponent(fullPost.authorName)}/${currentShortId}`;
            window.history.replaceState(window.history.state, '', prettyPath);
            window.dispatchEvent(new CustomEvent('yuhengge:url-updated', { detail: prettyPath }));
          } catch {
            // Ignore in restricted environments
          }

          // Increment views count once per day (skip author's own views & paused quota)
          if (user && user.uid !== fullPost.authorId && !hasCountedPostView(postId) && !isQuotaPaused()) {
            markPostViewCounted(postId);
            const nextViews = (fullPost.views || 0) + 1;
            const postWithView = { ...fullPost, views: nextViews };
            upsertCachedPost(postWithView);
            supabaseDb.incrementPostView(postId).catch((err) => {
              if (isRateLimitOrTransientError(err)) markQuotaPaused(false);
              else console.warn("Failed to update views count:", err);
            });
          }

          // Auto-update offline cache if it was already marked for offline
          const offlineListStr = safeLocalStorage.getItem('offline_saved_posts');
          if (offlineListStr) {
            try {
              const list = JSON.parse(offlineListStr) as any[];
              if (list.some(p => p.id === postId)) {
                safeLocalStorage.setItem(`offline_post_${postId}`, JSON.stringify(fullPost));
              }
            } catch (e) {
              console.warn("Error parsing offline list for auto-cache update", e);
            }
          }
        } else {
          console.error("No such article post available");
          const cached = safeLocalStorage.getItem(`offline_post_${postId}`);
          if (cached) {
            try {
              const parsed = JSON.parse(cached) as Post;
              setPost(parsed);
              if (parsed.isR18) {
                if (isMinorFromBirthday(user?.birthday)) {
                  setShowR18Warning(false);
                  setIsR18Expanded(false);
                } else {
                  const warningNeeded = shouldShowR18Warning();
                  if (warningNeeded) {
                    setShowR18Warning(true);
                    setIsR18Expanded(false);
                  } else {
                    setShowR18Warning(false);
                    setIsR18Expanded(true);
                  }
                }
              }
              setToastMessage({ type: 'success', text: '您当前处于离线状态，已为您加载本地缓存版本。' });
              setTimeout(() => setToastMessage(null), 4000);
            } catch (e) {
              console.error("Failed to parse cached post:", e);
            }
          }
        }
      } catch (err) {
        console.error("Failed to load post detail:", err);
        const cached = safeLocalStorage.getItem(`offline_post_${postId}`);
        if (cached) {
          try {
            const parsed = JSON.parse(cached) as Post;
            setPost(parsed);
            if (parsed.isR18) {
              if (isMinorFromBirthday(user?.birthday)) {
                setShowR18Warning(false);
                setIsR18Expanded(false);
              } else {
                const warningNeeded = shouldShowR18Warning();
                if (warningNeeded) {
                  setShowR18Warning(true);
                  setIsR18Expanded(false);
                } else {
                  setShowR18Warning(false);
                  setIsR18Expanded(true);
                }
              }
            }
            setToastMessage({ type: 'success', text: '网络连接受限，已为您加载已下载的离线版本。' });
            setTimeout(() => setToastMessage(null), 4000);
          } catch (e) {
            console.error("Failed to parse cached post on error fallback:", e);
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchPost();
    return () => {
      cancelled = true;
    };
  }, [postId]);

  // Record access in history with 10-min cooldown + local/shared history cache
  useEffect(() => {
    const uid = user?.uid;
    if (!uid || !post) return;
    if (isQuotaPaused() || !shouldTouchPostHistory(uid, post.id)) return;
    markPostHistoryTouched(uid, post.id);

    const recordAccess = async () => {
      try {
        let existingProgress = getCachedHistoryProgress(uid, post.id);
        if (existingProgress === null) {
          const cachedHistory = await getCachedUserHistory(uid);
          const matched = cachedHistory.find((h) => h.postId === post.id);
          existingProgress = matched?.progress || 0;
          setCachedHistoryProgress(uid, post.id, existingProgress);
        }
        const nowIso = new Date().toISOString();
        const historyItem = {
          id: `${uid}_${post.id}`,
          userId: uid,
          postId: post.id,
          postTitle: post.title,
          authorName: post.authorName,
          coverImage: post.coverImage || post.images?.[0] || '',
          isR18: Boolean(post.isR18),
          progress: existingProgress,
          updatedAt: nowIso
        };
        await supabaseDb.upsertHistory(historyItem);
        upsertCachedUserHistory(uid, historyItem);
      } catch (err) {
        if (isRateLimitOrTransientError(err)) {
          markQuotaPaused(false);
        } else {
          console.warn("Failed to record access in history:", err);
        }
      }
    };

    recordAccess();
  }, [post?.id, user?.uid]);

  // Load cached follow status
  useEffect(() => {
    const uid = user?.uid;
    if (!uid || !post?.authorId || uid === post.authorId) {
      setIsFollowing(false);
      setFollowingLoading(false);
      return;
    }

    let cancelled = false;
    getCachedIsFollowing(uid, post.authorId)
      .then((following) => {
        if (!cancelled) {
          setIsFollowing(following);
          setFollowingLoading(false);
        }
      })
      .catch((err) => {
        console.error("Failed to check follow status:", err);
        if (!cancelled) setFollowingLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.uid, post?.authorId]);

  // Load cached bookmark state
  useEffect(() => {
    const uid = user?.uid;
    if (!uid || !postId) {
      setBookmarkState('none');
      return;
    }

    let cancelled = false;
    getCachedPostBookmarkState(uid, postId)
      .then((st) => {
        if (!cancelled) setBookmarkState(st);
      })
      .catch((err) => {
        console.warn("Failed to load bookmark state:", err);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.uid, postId]);

  // Load cached comments (bounded to 60)
  useEffect(() => {
    const uid = user?.uid;
    if (!postId || !uid) return;

    let cancelled = false;
    getCachedPostComments(postId)
      .then((loaded) => {
        if (!cancelled) setComments(loaded);
      })
      .catch((err) => {
        console.error("Failed to fetch comments:", err);
      });

    return () => {
      cancelled = true;
    };
  }, [postId, user?.uid]);

  // Load bounded recommendation pool once per post using shared client cache
  useEffect(() => {
    if (!post?.id) return;
    let cancelled = false;
    setLoadingRecommendations(true);

    getCachedPublishedPostsPool()
      .then((pool) => {
        if (!cancelled) {
          setRecommendationPool(pool);
        }
      })
      .catch((err) => {
        console.warn("Failed to fetch recommendations:", err);
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingRecommendations(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [post?.id]);

  // Compute recommendation lists & R18 filtering synchronously in memory (0 Firestore reads on R18/Safe Mode toggle)
  const { authorPosts, tagMatchedPosts, guessYouLikePosts, relatedPosts } = useMemo(() => {
    if (!post) {
      return {
        authorPosts: [] as Post[],
        tagMatchedPosts: [] as Post[],
        guessYouLikePosts: [] as Post[],
        relatedPosts: [] as Post[],
      };
    }

    const filterR18Active = isR18FilterEnabledForUser(user);
    const r18Set = new Set(r18AuthorIds);
    const eligiblePosts = recommendationPool.filter((p) => {
      if (p.id === post.id) return false;
      if (filterR18Active && (p.isR18 || r18Set.has(p.authorId))) return false;
      return true;
    });

    const sameAuthor = eligiblePosts
      .filter((p) => p.authorId === post.authorId)
      .sort((a, b) => (b.views || 0) - (a.views || 0))
      .slice(0, 3);

    const matchedTags = eligiblePosts
      .filter((p) => p.authorId !== post.authorId)
      .map((p) => {
        const overlapCount = (p.tags || []).filter((t) => (post.tags || []).includes(t)).length;
        return { post: p, overlapCount };
      })
      .filter((item) => item.overlapCount > 0)
      .sort((a, b) => b.overlapCount - a.overlapCount || (b.post.likes || 0) - (a.post.likes || 0))
      .map((item) => item.post)
      .slice(0, 3);

    const guess = eligiblePosts
      .filter((p) => !sameAuthor.some((sa) => sa.id === p.id) && !matchedTags.some((mt) => mt.id === p.id))
      .sort((a, b) => {
        const scoreA = (a.likes || 0) * 3 + (a.views || 0) + (a.collects || 0) * 5;
        const scoreB = (b.likes || 0) * 3 + (b.views || 0) + (b.collects || 0) * 5;
        return scoreB - scoreA;
      })
      .slice(0, 3);

    return {
      authorPosts: sameAuthor,
      tagMatchedPosts: matchedTags,
      guessYouLikePosts: guess,
      relatedPosts: eligiblePosts.slice(0, 3),
    };
  }, [recommendationPool, r18AuthorIds, post?.id, post?.authorId, post?.tags, user?.filterR18, user?.birthday, isMinorLocked]);

  // Reader Short Reviews (读后感) cached fetch (bounded to 30)
  useEffect(() => {
    if (!postId) return;
    let cancelled = false;
    getCachedPostReviews(postId)
      .then((loaded) => {
        if (!cancelled) setShortReviews(loaded);
      })
      .catch((err) => {
        console.error("Failed to load short reviews:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [postId]);

  // Author Questions (问作者) cached fetch (bounded to 30)
  useEffect(() => {
    if (!postId) return;
    let cancelled = false;
    getCachedPostQuestions(postId)
      .then((loaded) => {
        if (!cancelled) setAuthorQuestions(loaded);
      })
      .catch((err) => {
        console.error("Failed to load author questions:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [postId]);

  // Fetch cached author posts to calculate growth level (5-min TTL)
  useEffect(() => {
    if (!post?.authorId) return;
    let cancelled = false;
    getCachedAuthorPosts(post.authorId)
      .then((loaded) => {
        if (!cancelled) {
          setAuthorAllPosts(loaded);
        }
      })
      .catch(err => console.error("Failed to load author all posts for level:", err));
    return () => {
      cancelled = true;
    };
  }, [post?.authorId]);

  // Helper functions for short reviews and questions
  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setToastMessage({ type: 'error', text: '您当前处于离线模式，无法提交短评，请连接网络后重试。' });
      setTimeout(() => setToastMessage(null), 3000);
      return;
    }
    if (!user || !postId || !newReview.trim() || reviewSubmitting) return;
    setReviewSubmitting(true);
    try {
      const created = await supabaseDb.createShortReview({
        postId,
        userId: user.uid,
        username: user.username,
        avatar: user.avatar || '',
        content: newReview.trim(),
        isFeatured: false,
        createdAt: new Date().toISOString()
      });
      setShortReviews((prev) => {
        const next = [...prev, created].sort((a, b) => {
          if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        });
        setCachedPostReviews(postId, next);
        return next;
      });
      setNewReview('');
      setToastMessage({ type: 'success', text: '发布短评成功！欢迎作者精选推荐。' });
    } catch (err) {
      console.error("Failed to submit short review:", err);
      setToastMessage({ type: 'error', text: '发布失败，请重试。' });
    } finally {
      setReviewSubmitting(false);
    }
  };

  const handleToggleFeatureReview = async (reviewId: string, currentFeatured: boolean) => {
    if (!isOnline) {
      setToastMessage({ type: 'error', text: '您当前处于离线模式，无法管理精选。' });
      setTimeout(() => setToastMessage(null), 3000);
      return;
    }
    if (!user || !post || user.uid !== post.authorId) return;
    try {
      await supabaseDb.toggleShortReviewFeatured(reviewId, !currentFeatured);
      setShortReviews((prev) => {
        const next = prev
          .map((r) => (r.id === reviewId ? { ...r, isFeatured: !currentFeatured } : r))
          .sort((a, b) => {
            if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
          });
        setCachedPostReviews(postId, next);
        return next;
      });
      setToastMessage({ type: 'success', text: !currentFeatured ? '已设为精选短评！将在顶部优先展示。' : '已取消精选。' });
    } catch (err) {
      console.error("Failed to toggle feature review:", err);
    }
  };

  const handleAskQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setToastMessage({ type: 'error', text: '您当前处于离线模式，无法向作者提问。' });
      setTimeout(() => setToastMessage(null), 3000);
      return;
    }
    if (!user || !postId || !newQuestion.trim() || questionSubmitting) return;
    setQuestionSubmitting(true);
    try {
      const created = await supabaseDb.createQuestion({
        postId,
        userId: user.uid,
        username: user.username,
        avatar: user.avatar || '',
        question: newQuestion.trim(),
        createdAt: new Date().toISOString()
      });
      setAuthorQuestions((prev) => {
        const next = [created, ...prev];
        setCachedPostQuestions(postId, next);
        return next;
      });
      setNewQuestion('');
      setToastMessage({ type: 'success', text: '提问成功！请耐心等待作者回复。' });
    } catch (err) {
      console.error("Failed to submit question:", err);
      setToastMessage({ type: 'error', text: '提问失败，请重试。' });
    } finally {
      setQuestionSubmitting(false);
    }
  };

  const handleAnswerQuestion = async (questionId: string) => {
    if (!user || !post || user.uid !== post.authorId || !newAnswer.trim() || answerSubmitting) return;
    setAnswerSubmitting(true);
    try {
      const trimmedAnswer = newAnswer.trim();
      const answeredAt = await supabaseDb.answerQuestion(questionId, trimmedAnswer);
      setAuthorQuestions((prev) => {
        const next = prev.map((q) =>
          q.id === questionId ? { ...q, answer: trimmedAnswer, answeredAt } : q
        );
        setCachedPostQuestions(postId, next);
        return next;
      });
      setNewAnswer('');
      setAnsweringQuestionId(null);
      setToastMessage({ type: 'success', text: '已回复读者提问！' });
    } catch (err) {
      console.error("Failed to answer question:", err);
      setToastMessage({ type: 'error', text: '回复失败，请重试。' });
    } finally {
      setAnswerSubmitting(false);
    }
  };

  // Author Growth Level MEMO
  const authorGrowth = React.useMemo(() => {
    const count = authorAllPosts.length;
    const totalLikes = authorAllPosts.reduce((sum, p) => sum + (p.likes || 0), 0);
    const totalViews = authorAllPosts.reduce((sum, p) => sum + (p.views || 0), 0);
    const points = count * 20 + totalLikes * 8 + totalViews * 1;
    
    let level = '青铜作家';
    let nextLevel = '白银作家';
    let minPoints = 0;
    let nextPoints = 120;
    let badgeColor = 'from-amber-600 to-amber-500';
    let icon = '🥉';
    
    if (points >= 1500) {
      level = '钻石作家';
      nextLevel = '已达最高级';
      minPoints = 1500;
      nextPoints = 1500;
      badgeColor = 'from-cyan-600 to-indigo-500';
      icon = '💎';
    } else if (points >= 500) {
      level = '黄金作家';
      nextLevel = '钻石作家';
      minPoints = 500;
      nextPoints = 1500;
      badgeColor = 'from-yellow-500 to-amber-500';
      icon = '🥇';
    } else if (points >= 120) {
      level = '白银作家';
      nextLevel = '黄金作家';
      minPoints = 120;
      nextPoints = 500;
      badgeColor = 'from-slate-500 to-slate-400';
      icon = '🥈';
    }
    
    const percent = nextPoints === minPoints ? 100 : Math.min(100, Math.max(0, ((points - minPoints) / (nextPoints - minPoints)) * 100));
    return { level, nextLevel, points, nextPoints, percent, badgeColor, icon };
  }, [authorAllPosts]);

  // Throttled & coalesced reading progress sync:
  // Only writes when progress jumps >= 20% after >= 45s (or hits >= 95%), or delta >= 5% on unmount/pagehide.
  const lastFlushedProgressRef = useRef<{ postId: string; progress: number; time: number }>({
    postId: '',
    progress: -1,
    time: 0,
  });
  const latestProgressContextRef = useRef<{
    uid: string;
    post: Post | null;
    progress: number;
    bookmarkState: string;
  }>({ uid: '', post: null, progress: 0, bookmarkState: 'none' });

  const flushProgressToFirestore = React.useCallback(async (force = false) => {
    if (isQuotaPaused()) return;
    const { uid, post: targetPost, progress: rawProgress, bookmarkState: bState } = latestProgressContextRef.current;
    if (!uid || !targetPost || rawProgress <= 0) return;

    const roundedProgress = Math.round(rawProgress);
    const last = lastFlushedProgressRef.current;
    const samePost = last.postId === targetPost.id;
    const delta = samePost ? Math.abs(roundedProgress - last.progress) : roundedProgress;
    const elapsed = Date.now() - last.time;

    if (samePost && roundedProgress === last.progress) return;
    if (!force) {
      const reachedEnd = roundedProgress >= 95 && (!samePost || last.progress < 95);
      if (!reachedEnd && (delta < 20 || elapsed < 45000)) {
        return;
      }
    } else if (samePost && delta < 5) {
      return;
    }

    lastFlushedProgressRef.current = {
      postId: targetPost.id,
      progress: roundedProgress,
      time: Date.now(),
    };
    setCachedHistoryProgress(uid, targetPost.id, roundedProgress);

    try {
      const nowIso = new Date().toISOString();
      const historyItem = {
        id: `${uid}_${targetPost.id}`,
        userId: uid,
        postId: targetPost.id,
        postTitle: targetPost.title,
        authorName: targetPost.authorName,
        coverImage: targetPost.coverImage || targetPost.images?.[0] || '',
        isR18: Boolean(targetPost.isR18),
        progress: roundedProgress,
        updatedAt: nowIso
      };
      await supabaseDb.upsertHistory(historyItem);
      upsertCachedUserHistory(uid, historyItem);

      if (bState !== 'none') {
        await supabaseDb.upsertBookmark({
          id: `${uid}_${targetPost.id}`,
          userId: uid,
          postId: targetPost.id,
          postTitle: targetPost.title,
          authorName: targetPost.authorName,
          coverImage: targetPost.coverImage || targetPost.images?.[0] || '',
          isR18: Boolean(targetPost.isR18),
          state: bState as 'want' | 'reading' | 'read',
          progress: roundedProgress,
          updatedAt: nowIso,
        });
      }
    } catch (err) {
      if (isRateLimitOrTransientError(err)) {
        markQuotaPaused(false);
      } else {
        console.warn("Background history sync failed:", err);
      }
    }
  }, []);

  useEffect(() => {
    latestProgressContextRef.current = {
      uid: user?.uid || '',
      post,
      progress: scrollProgress,
      bookmarkState,
    };

    if (!user?.uid || !post || scrollProgress <= 0) return;
    setCachedHistoryProgress(user.uid, post.id, scrollProgress);

    const timer = setTimeout(() => {
      flushProgressToFirestore(false).catch(() => {});
    }, 30000);

    return () => clearTimeout(timer);
  }, [scrollProgress, user?.uid, post?.id, bookmarkState, flushProgressToFirestore]);

  useEffect(() => {
    const handleVisibilityOrHide = () => {
      if (document.visibilityState === 'hidden') {
        flushProgressToFirestore(true).catch(() => {});
      }
    };
    const handlePageHide = () => {
      flushProgressToFirestore(true).catch(() => {});
    };
    document.addEventListener('visibilitychange', handleVisibilityOrHide);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrHide);
      window.removeEventListener('pagehide', handlePageHide);
      flushProgressToFirestore(true).catch(() => {});
    };
  }, [post?.id, user?.uid, flushProgressToFirestore]);

  const handleCopyTitle = async () => {
    if (!post) return;
    const copied = await copyTextToClipboard(post.title);
    if (copied) {
      setCopiedTitle(true);
      setTimeout(() => setCopiedTitle(false), 2000);
    } else {
      showTtsToast('error', '复制标题失败，请长按标题手动复制。', 3000);
    }
  };

  const handleCopyLink = async () => {
    if (!post) return;
    const shareUrl = buildPostShareUrl(post.authorName, post.shortId);
    const copied = await copyTextToClipboard(shareUrl);
    if (copied) {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } else {
      showTtsToast('error', '复制分享链接失败，请长按链接手动复制。', 3000);
    }
  };

  const handleFollowToggle = async () => {
    if (!user || !post) return;
    const followDocId = `${user.uid}_${post.authorId}`;

    try {
      if (isFollowing) {
        await supabaseDb.unfollowUser(user.uid, post.authorId);
        setIsFollowing(false);
        updateCachedFollowStatus(user.uid, post.authorId, false);
        setToastMessage({
          type: 'success',
          text: `已取消关注「${post.authorName}」`
        });
      } else {
        const followPayload = {
          id: followDocId,
          followerId: user.uid,
          followerName: user.username,
          followerAvatar: user.avatar || '',
          followingId: post.authorId,
          followingName: post.authorName,
          followingAvatar: '',
          createdAt: new Date().toISOString()
        };
        await supabaseDb.followUser(followPayload);
        setIsFollowing(true);
        updateCachedFollowStatus(user.uid, post.authorId, true, followPayload);

        // Send a notification to the followed author
        await supabaseDb.createNotification({
          recipientId: post.authorId,
          senderId: user.uid,
          senderName: user.username,
          senderAvatar: user.avatar || '',
          type: 'follow',
          title: '新增关注通知',
          body: `「${user.username}」关注了您！`,
          read: false,
          createdAt: new Date().toISOString(),
        });

        setToastMessage({
          type: 'success',
          text: `成功关注「${post.authorName}」！`
        });
      }
      setTimeout(() => setToastMessage(null), 3000);
    } catch (err: any) {
      console.error("Follow operation failed:", err);
      setToastMessage({
        type: 'error',
        text: "关注操作失败: " + (err.message || String(err))
      });
      setTimeout(() => setToastMessage(null), 4000);
    }
  };

  const handleLike = async () => {
    if (!user || !post) return;
    if (liking) return;

    setLiking(true);
    const userId = user.uid;

    try {
      const res = await supabaseDb.togglePostLike(post.id);

      const updatedPost: Post = {
        ...post,
        likes: res.likes,
        likers: res.likers,
      };
      setPost(updatedPost);
      upsertCachedPost(updatedPost);

      if (res.liked && post.authorId !== userId) {
        try {
          await supabaseDb.createNotification({
            recipientId: post.authorId,
            senderId: userId,
            senderName: user.username,
            senderAvatar: user.avatar || '',
            type: 'like',
            title: '文章点赞通知',
            body: `「${user.username}」赞赏了您的博文《${post.title}》`,
            postId: post.id,
            postTitle: post.title,
            read: false,
            createdAt: new Date().toISOString(),
          });
        } catch (notifErr) {
          console.error("Failed to push like notification:", notifErr);
        }
      }

      setToastMessage({
        type: 'success',
        text: res.liked ? "点赞赞赏文章成功！" : "已取消赞赏！"
      });
      setTimeout(() => setToastMessage(null), 3500);
    } catch (err: any) {
      console.error("Liking failed:", err);
      setToastMessage({
        type: 'error',
        text: "点赞操作失败: " + (err.message || String(err))
      });
      setTimeout(() => setToastMessage(null), 4000);
    } finally {
      setLiking(false);
    }
  };

  const handleUpdateBookmark = async (state: 'want' | 'reading' | 'read') => {
    if (!user || !post) return;

    try {
      const bookmarkPayload = {
        id: `${user.uid}_${post.id}`,
        userId: user.uid,
        postId: post.id,
        postTitle: post.title,
        authorName: post.authorName,
        coverImage: post.coverImage || post.images?.[0] || '',
        isR18: Boolean(post.isR18),
        state: state,
        progress: Math.round(scrollProgress),
        updatedAt: new Date().toISOString()
      };
      await supabaseDb.upsertBookmark(bookmarkPayload);

      const previousState = bookmarkState;
      setBookmarkState(state);
      upsertCachedUserBookmark(user.uid, bookmarkPayload);

      if (previousState === 'none') {
        const nextCollects = await supabaseDb.adjustPostCollects(post.id, 1);
        const nextPost = { ...post, collects: nextCollects };
        setPost(nextPost);
        upsertCachedPost(nextPost);
      }

      setToastMessage({
        type: 'success',
        text: `已将文章归类为 [${state === 'want' ? '想读' : state === 'reading' ? '在读' : '已读'}] 并同步至书架`
      });
      setTimeout(() => setToastMessage(null), 3000);
    } catch (err: any) {
      console.error("Bookmark sync failed:", err);
      setToastMessage({ type: 'error', text: "同步书架失败：" + err.message });
      setTimeout(() => setToastMessage(null), 3000);
    }
  };

  const handleRemoveBookmark = async () => {
    if (!user || !post) return;

    try {
      await supabaseDb.deleteBookmark(`${user.uid}_${post.id}`);
      setBookmarkState('none');
      removeCachedUserBookmark(user.uid, post.id);

      if ((post.collects || 0) > 0) {
        const nextCollects = await supabaseDb.adjustPostCollects(post.id, -1);
        const nextPost = { ...post, collects: nextCollects };
        setPost(nextPost);
        upsertCachedPost(nextPost);
      }

      setToastMessage({ type: 'success', text: "已从您的读者书架移出该文章。" });
      setTimeout(() => setToastMessage(null), 3000);
    } catch (err: any) {
      console.error("Remove bookmark failed:", err);
    }
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setToastMessage({ type: 'error', text: '您当前处于离线模式，无法发表评论。' });
      setTimeout(() => setToastMessage(null), 3000);
      return;
    }
    if (!user || !post || !newCommentText.trim()) return;

    if (user.isMuted) {
      setToastMessage({ type: 'error', text: "您已被管理员禁言，无法发表评论。如有疑问请联系客服/站长。" });
      setTimeout(() => setToastMessage(null), 4000);
      return;
    }

    setSubmittingComment(true);
    try {
      const createdComment = await supabaseDb.createComment({
        postId: post.id,
        userId: user.uid,
        username: user.username,
        avatar: user.avatar || '',
        content: newCommentText.trim(),
        createdAt: new Date().toISOString(),
        replies: []
      });
      setComments((prev) => {
        const next = [createdComment, ...prev];
        setCachedPostComments(post.id, next);
        return next;
      });

      setNewCommentText('');
      setToastMessage({ type: 'success', text: "评论成功发表！" });
      setTimeout(() => setToastMessage(null), 3000);
    } catch (err: any) {
      console.error("Comment submit failed:", err);
      setToastMessage({ type: 'error', text: "提交评论失败，请重试。" });
      setTimeout(() => setToastMessage(null), 3000);
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleAddReply = async (commentId: string) => {
    if (!user || !post || !replyText.trim()) return;

    if (user.isMuted) {
      setToastMessage({ type: 'error', text: "您已被管理员禁言，无法进行回复。如有疑问请联系客服/站长。" });
      setTimeout(() => setToastMessage(null), 4000);
      return;
    }

    try {
      const targetComment = comments.find((c) => c.id === commentId);
      const newReply: CommentReply = {
        id: `reply-${Date.now()}`,
        authorId: user.uid,
        authorName: user.username,
        content: replyText.trim(),
        createdAt: new Date().toISOString()
      };

      const nextReplies = await supabaseDb.appendCommentReply(commentId, newReply);

      setComments((prev) => {
        const next = prev.map((c) =>
          c.id === commentId
            ? { ...c, replies: nextReplies.length > 0 ? nextReplies : [...(c.replies || []), newReply] }
            : c
        );
        setCachedPostComments(post.id, next);
        return next;
      });

      if (targetComment && targetComment.userId !== user.uid) {
        await supabaseDb.createNotification({
          recipientId: targetComment.userId,
          senderId: user.uid,
          senderName: user.username,
          senderAvatar: user.avatar || '',
          type: 'system',
          title: '您的评论收到了作者回复',
          body: `作者「${user.username}」回复了您在《${post.title}》下的留言`,
          postId: post.id,
          postTitle: post.title,
          read: false,
          createdAt: new Date().toISOString()
        });
      }

      setReplyText('');
      setReplyingCommentId(null);
      setToastMessage({ type: 'success', text: "作者回复已同步！" });
      setTimeout(() => setToastMessage(null), 3000);
    } catch (err: any) {
      console.error("Reply submit failed:", err);
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !post) return;

    setSubmittingReport(true);
    try {
      await supabaseDb.createReport({
        postId: post.id,
        postTitle: post.title,
        reporterId: user.uid,
        reporterName: user.username,
        reason: reportReason,
        details: reportDetails.trim(),
        status: 'pending',
        createdAt: new Date().toISOString()
      });

      setShowReportModal(false);
      setReportDetails('');
      setToastMessage({ type: 'success', text: "举报已妥善收到，系统安全人员会于24小时内人工核验！" });
      setTimeout(() => setToastMessage(null), 4000);
    } catch (err: any) {
      console.error("Report submission failed:", err);
      setToastMessage({ type: 'error', text: "提交举报失败，请重试。" });
      setTimeout(() => setToastMessage(null), 4000);
    } finally {
      setSubmittingReport(false);
    }
  };

  const initiateDelete = () => {
    setShowDeleteModal(true);
  };

  const executeDelete = async () => {
    if (!post) return;
    setDeleting(true);
    setToastMessage(null);

    try {
      await supabaseDb.deletePost(post.id);
      removeCachedPost(post.id);
      invalidateHomePostsCache();

      setToastMessage({ type: 'success', text: "博文已成功永久移除！" });
      setTimeout(() => {
        setShowDeleteModal(false);
        onBack();
      }, 1500);
    } catch (err: any) {
      console.error("Delete post failed:", err);
      setToastMessage({ type: 'error', text: "删除文章出错：" + (err.message || String(err)) });
      setTimeout(() => setToastMessage(null), 4500);
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-32 container mx-auto">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
        <span className="text-sm font-medium text-gray-500 mt-4">正在加载尊享排版文章...</span>
      </div>
    );
  }

  if (!post) {
    return (
      <div className="max-w-xl mx-auto mt-20 p-8 text-center bg-white rounded-2xl border border-gray-100 shadow-sm">
        <h3 className="text-lg font-bold text-gray-900 font-display">文章未找到</h3>
        <p className="text-gray-500 mt-2 text-sm">该文章可能已被作者删除或移动。</p>
        <button
          onClick={onBack}
          className="mt-6 px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-semibold hover:bg-indigo-500 transition-colors shadow-sm"
        >
          返回名册首页
        </button>
      </div>
    );
  }

  const isAlreadyLiked = user ? post.likers?.includes(user.uid) : false;
  const isAuthor = user ? post.authorId === user.uid : false;
  const isAdminOrOwner = user ? user.role === 'owner' : false;

  const userLevel = calculateReaderLevel(totalReadingMinutes);
  const requiredLevel = post ? ((post as any).minLevel || 1) : 1;
  const isLevelTooLow = userLevel < requiredLevel;
  const isAuthorOrOwner = user && post && (user.uid === post.authorId || user.role === 'owner' || user.email === 'zhoyilee@gmail.com');
  const showContentGate = isLevelTooLow && !isAuthorOrOwner;

  const currentChapterIndex = post ? seriesChapters.findIndex(ch => ch.id === post.id) : -1;
  const prevChapter = currentChapterIndex > 0 ? seriesChapters[currentChapterIndex - 1] : null;
  const nextChapter = currentChapterIndex >= 0 && currentChapterIndex < seriesChapters.length - 1 ? seriesChapters[currentChapterIndex + 1] : null;

  return (
    <div className="max-w-3xl lg:max-w-4xl mx-auto px-3 sm:px-6 py-5 sm:py-8">
      {/* Visual Reading Progress Bar */}
      <div className="fixed top-0 left-0 w-full h-[3px] bg-gray-100/30 z-[99] pointer-events-none">
        <div 
          className="bg-gradient-to-r from-indigo-500 to-indigo-600 h-full transition-all duration-75 ease-out shadow-[0_1px_4px_rgba(79,70,229,0.3)]"
          style={{ width: `${scrollProgress}%` }}
        />
      </div>

      {/* Navigator headers */}
      {!isFocusMode ? (
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8 border-b border-gray-100 pb-4" id="post-detail-unified-header">
          <div className="flex items-center gap-3 overflow-x-auto scrollbar-none w-full md:w-auto">
            {/* Back button */}
            <button
              onClick={onBack}
              className="group inline-flex items-center justify-center h-9 w-9 rounded-full bg-white border border-gray-200 text-gray-500 hover:text-indigo-600 hover:border-indigo-200 hover:bg-indigo-50/30 transition-all shadow-3xs cursor-pointer shrink-0"
              title="返回列表"
            >
              <ArrowLeft className="h-4 w-4 transition-transform group-hover:-translate-x-0.5" />
            </button>

            {/* Unified Action Pill Toolbar */}
            <div className="flex items-center gap-1.5 bg-gray-50/80 backdrop-blur-md border border-gray-250/50 p-1 rounded-2xl overflow-x-auto scrollbar-none max-w-full">
              <button
                onClick={() => onToggleFocusMode?.(true)}
                className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-xl bg-white hover:bg-indigo-50 hover:text-indigo-600 text-gray-600 transition-all font-semibold text-xs border border-gray-150 shadow-3xs cursor-pointer shrink-0"
                title="进入无干扰沉浸阅读模式"
              >
                <BookOpen className="h-3.5 w-3.5 text-indigo-500" />
                <span className="inline">沉浸模式</span>
              </button>

              <button
                onClick={() => {
                  if (isTtsActive) {
                    handleStopTts();
                  } else {
                    handleStartTts();
                  }
                }}
                className={`inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-xl border transition-all text-xs font-bold shadow-3xs cursor-pointer shrink-0 ${
                  isTtsActive 
                    ? 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'
                    : 'bg-white border-gray-150 text-gray-600 hover:bg-indigo-50 hover:text-indigo-600'
                }`}
                title="智能AI语音朗读专栏"
              >
                <Headphones className={`h-3.5 w-3.5 ${isTtsActive ? 'animate-pulse text-rose-500' : 'text-gray-400'}`} />
                <span className="inline">{isTtsActive ? '关闭朗读' : '智能朗读'}</span>
              </button>

              <button
                onClick={handleToggleOfflineSave}
                className={`inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-xl border transition-all text-xs font-bold shadow-3xs cursor-pointer shrink-0 ${
                  isOfflineSaved
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                    : 'bg-white border-gray-150 text-gray-600 hover:bg-gray-50'
                }`}
                title={isOfflineSaved ? '已保存离线缓存，点击可取消' : '保存该文至本地，无网环境下亦可畅读'}
              >
                <Smartphone className={`h-3.5 w-3.5 ${isOfflineSaved ? 'text-emerald-500' : 'text-gray-400'}`} />
                <span className="inline">{isOfflineSaved ? '已存离线' : '离线保存'}</span>
              </button>

              <button
                onClick={handleDownloadTxt}
                className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-xl border border-gray-150 bg-white text-gray-600 hover:bg-indigo-50 hover:text-indigo-600 transition-all font-semibold text-xs shadow-3xs cursor-pointer shrink-0"
                title="一键导出为 TXT 纯文本小说文件"
              >
                <Download className="h-3.5 w-3.5 text-indigo-500" />
                <span className="inline">导出TXT</span>
              </button>

              <button
                onClick={async () => {
                  if (!post?.content) return;
                  const copied = await copyTextToClipboard(post.content);
                  if (copied) {
                    showTtsToast('success', '📋 文章内容已成功复制到剪贴板！', 2500);
                  } else {
                    showTtsToast('error', '复制失败：当前环境未授予剪贴板权限，请长按正文手动选择复制。', 3500);
                  }
                }}
                className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-xl border border-gray-150 bg-white text-gray-600 hover:bg-gray-50 hover:text-indigo-600 transition-all font-semibold text-xs shadow-3xs cursor-pointer shrink-0"
                title="一键复制本篇文章的文字内容"
              >
                <Copy className="h-3.5 w-3.5 text-gray-400" />
                <span className="inline">复制全文</span>
              </button>
            </div>
          </div>

          {user && (isAuthor || isAdminOrOwner) && (
            <div className="relative">
              <button
                onClick={() => setAuthorMenuOpen(!authorMenuOpen)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-white hover:bg-zinc-800 transition-all font-bold text-xs shadow-sm cursor-pointer"
                title="作者与站长管理工具"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>作者管理工具</span>
                <ChevronDown className={`h-3 w-3 transition-transform duration-200 ${authorMenuOpen ? 'rotate-180' : ''}`} />
              </button>

              {authorMenuOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setAuthorMenuOpen(false)} />
                  <div className="absolute right-0 mt-2 w-52 bg-white border border-gray-150 rounded-2xl shadow-xl z-40 p-1.5 space-y-1 divide-y divide-gray-100 overflow-hidden animate-in fade-in slide-in-from-top-1 text-left">
                    <div className="p-1 text-[10px] text-gray-400 font-bold uppercase tracking-wider px-2 font-mono">
                      Management Tools
                    </div>
                    <div className="space-y-1 pt-1.5">
                      {user.role === 'owner' && post.status === 'published' && (
                        <button
                          disabled={recommending}
                          onClick={() => {
                            handleToggleRecommend();
                            setAuthorMenuOpen(false);
                          }}
                          className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-left text-xs font-semibold transition-all cursor-pointer ${
                            post.isRecommended && post.recommendedAt && (new Date().getTime() - new Date(post.recommendedAt).getTime() < 48 * 60 * 60 * 1000)
                              ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                              : 'text-gray-700 hover:bg-gray-50'
                          }`}
                        >
                          <Star className={`h-3.5 w-3.5 ${post.isRecommended && post.recommendedAt && (new Date().getTime() - new Date(post.recommendedAt).getTime() < 48 * 60 * 60 * 1000) ? 'fill-amber-500 text-amber-600' : 'text-gray-400'}`} />
                          <span>
                            {post.isRecommended && post.recommendedAt && (new Date().getTime() - new Date(post.recommendedAt).getTime() < 48 * 60 * 60 * 1000) ? '取消站长推荐' : '置顶站长推荐'}
                          </span>
                        </button>
                      )}
                      
                      {isAuthor && (
                        <>
                          <button
                            onClick={() => {
                              handleDownloadMarkdown();
                              setAuthorMenuOpen(false);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-2 text-left text-xs font-semibold text-gray-700 hover:bg-gray-50 rounded-xl transition-all cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5 text-gray-400" />
                            <span>导出 Markdown 源文件</span>
                          </button>
                          
                          <button
                            disabled={backingUpToDrive}
                            onClick={() => {
                              handleBackupToDrive();
                              setAuthorMenuOpen(false);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-2 text-left text-xs font-semibold text-gray-700 hover:bg-gray-50 rounded-xl transition-all cursor-pointer disabled:opacity-50"
                          >
                            {backingUpToDrive ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-400" />
                            ) : (
                              <Cloud className="h-3.5 w-3.5 text-gray-400" />
                            )}
                            <span>备份至 Google Drive</span>
                          </button>
                          
                          <button
                            onClick={() => {
                              onEditPost(post.id);
                              setAuthorMenuOpen(false);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-2 text-left text-xs font-semibold text-indigo-600 hover:bg-indigo-50/50 rounded-xl transition-all cursor-pointer"
                          >
                            <Edit className="h-3.5 w-3.5 text-indigo-500" />
                            <span>修改编辑博文</span>
                          </button>
                        </>
                      )}

                      {(isAuthor || isAdminOrOwner) && (
                        <button
                          onClick={() => {
                            initiateDelete();
                            setAuthorMenuOpen(false);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-2 text-left text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-xl transition-all cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                          <span>删除此篇文章</span>
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      ) : null}

      {/* Main post container */}
      <motion.article
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
        className="bg-white rounded-2xl sm:rounded-3xl border border-gray-100 shadow-sm p-4 sm:p-8 lg:p-10 space-y-6"
      >
        <div ref={articleRef} className="space-y-6">
        {!isOnline && (
          <div className="flex items-start gap-2.5 p-3.5 bg-amber-50/75 rounded-2xl border border-amber-100 text-amber-800 text-xs font-semibold leading-relaxed mb-4">
            <WifiOff className="h-4 w-4 text-amber-600 animate-pulse shrink-0 mt-0.5" />
            <span>您目前处于离线模式。当前展示的是本地安全缓存的离线版本。部分动态评论/提问推荐板块将暂停提交，直到网络恢复。</span>
          </div>
        )}
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <h1 className="font-display font-bold text-gray-950 text-xl sm:text-3xl tracking-tight leading-snug flex-grow flex items-center gap-2 flex-wrap">
              {post.isR18 && (
                <span className="shrink-0 bg-rose-100 text-rose-700 text-xs font-extrabold px-2.5 py-0.5 rounded-lg border border-rose-250 font-mono tracking-wide uppercase">
                  R18 限制级
                </span>
              )}
              <span>{post.title}</span>
            </h1>
            {!isFocusMode && (
              <div className="flex flex-wrap gap-2 self-start shrink-0">
                <button
                  onClick={handleCopyTitle}
                  className="allow-copy shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-150 text-gray-500 hover:text-indigo-600 hover:border-indigo-100 hover:bg-indigo-50/50 transition-all text-xs font-semibold shadow-2xs cursor-pointer"
                  title="拷贝这篇博文的标题"
                >
                  {copiedTitle ? (
                    <>
                      <CheckCircle className="h-3.5 w-3.5 text-emerald-500" />
                      <span className="text-emerald-600">已拷贝</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>拷贝标题</span>
                    </>
                  )}
                </button>

                <button
                  onClick={handleCopyLink}
                  className="allow-copy shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-150 text-gray-500 hover:text-indigo-600 hover:border-indigo-100 hover:bg-indigo-50/50 transition-all text-xs font-semibold shadow-2xs cursor-pointer"
                  title="拷贝这篇博文的分享链接"
                >
                  {copiedLink ? (
                    <>
                      <CheckCircle className="h-3.5 w-3.5 text-emerald-500" />
                      <span className="text-emerald-600 font-bold">链接已复制</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5 text-indigo-500 animate-pulse" />
                      <span>复制分享链接</span>
                    </>
                  )}
                </button>

                <button
                  onClick={() => setShowShareCardModal(true)}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-150 text-gray-500 hover:text-indigo-600 hover:border-indigo-100 hover:bg-indigo-50/50 transition-all text-xs font-semibold shadow-2xs cursor-pointer"
                  title="将博文标题和金句生成美观的分享卡片图片"
                >
                  <Download className="h-3.5 w-3.5 text-indigo-500" />
                  <span>生成分享卡片</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-gray-500 pt-2 pb-4 border-b border-gray-100/80">
            <div className="flex flex-wrap items-center gap-4">
              {(() => {
                const isAuthorDeactivated = Boolean(
                  postAuthorProfile &&
                    (postAuthorProfile.isDeactivated || postAuthorProfile.status === 'deactivated')
                );
                const authorDisplayName = isAuthorDeactivated
                  ? '已注销用户'
                  : (postAuthorProfile?.username || post.authorName);
                const showCreatorTag = Boolean(
                  postAuthorProfile &&
                    !isAuthorDeactivated &&
                    (postAuthorProfile.role === 'author' || postAuthorProfile.role === 'owner')
                );
                const authorTagMeta = showCreatorTag
                  ? getAuthorTagMeta(postAuthorProfile?.authorTag)
                  : null;

                return (
                  <>
                    <div
                      onClick={() => {
                        if (onSelectAuthor) onSelectAuthor(post.authorId);
                      }}
                      className="flex items-center gap-1.5 text-gray-700 font-semibold hover:text-indigo-600 transition-colors cursor-pointer"
                      title="查看作者专栏主页"
                    >
                      <User className="h-4 w-4 text-indigo-600" />
                      <span>{authorDisplayName}</span>
                    </div>

                    {isAuthorDeactivated && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-stone-100 text-stone-500 border border-stone-200">
                        已注销
                      </span>
                    )}

                    {authorTagMeta && (
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${authorTagMeta.badgeClass}`}
                        title={authorTagMeta.description}
                      >
                        {authorTagMeta.label}
                      </span>
                    )}
                  </>
                );
              })()}

              {/* Author Level Badge */}
              <div 
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-gradient-to-r ${authorGrowth.badgeColor} text-white shadow-3xs border border-white/25 cursor-help`}
                title={`作者成长指数: ${authorGrowth.points} 积分。距离下一阶段需要 ${authorGrowth.nextPoints} 积分。`}
              >
                <span className="text-xs">{authorGrowth.icon}</span>
                <span>{authorGrowth.level}</span>
              </div>

              {/* Follow / Unfollow Button */}
              {user && user.uid !== post.authorId && !isFocusMode && (
                <button
                  onClick={handleFollowToggle}
                  disabled={followingLoading}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition-all shadow-2xs cursor-pointer ${
                    isFollowing
                      ? 'bg-gray-100 hover:bg-gray-200 text-gray-600 border border-gray-200'
                      : 'bg-indigo-600 hover:bg-indigo-700 text-white border border-indigo-700'
                  }`}
                >
                  {followingLoading ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : isFollowing ? (
                    <>
                      <UserCheck className="h-3 w-3 text-emerald-600" />
                      <span>已关注</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="h-3 w-3" />
                      <span>关注作者</span>
                    </>
                  )}
                </button>
              )}

              {/* Send Private Message Button */}
              {user && user.uid !== post.authorId && onStartChat && !isFocusMode && (
                <button
                  onClick={() => onStartChat(post.authorId)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition-all border border-gray-250 hover:bg-gray-50 text-gray-650 cursor-pointer shadow-2xs"
                  title="向作者发私人信件交流"
                >
                  <MessageSquare className="h-3 w-3 text-indigo-500" />
                  <span>发私信</span>
                </button>
              )}

              <div className="flex items-center gap-1">
                <Calendar className="h-4 w-4" />
                <span>{new Date(post.createdAt).toLocaleDateString()} 发布</span>
              </div>

              {post.views !== undefined && (
                <span className="text-gray-400">阅读 {post.views} 次</span>
              )}
            </div>

            {/* Abuse Report action */}
            {user && !isFocusMode && (
              <button
                onClick={() => setShowReportModal(true)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-400 hover:text-rose-600 transition-colors"
              >
                <AlertTriangle className="h-3 w-3" />
                <span>举报此文</span>
              </button>
            )}
          </div>
        </div>

        {/* Primary cover / gallery section */}
        {(() => {
          const primaryCover = post.coverImage || post.images?.[0] || '';
          const galleryImages = (post.images || []).filter((img) => img && img !== primaryCover);
          if (!primaryCover && galleryImages.length === 0) return null;
          const hideR18Media = Boolean(post.isR18 && (!isR18Expanded || isMinorLocked));

          return (
            <div className="space-y-3">
              {primaryCover && (
                <div
                  className={`max-w-2xl mx-auto w-full aspect-video rounded-2xl overflow-hidden border border-gray-100 bg-gray-50 shadow-2xs relative transition-all duration-500 ${
                    (hideR18Media || !user)
                      ? 'filter blur-3xl saturate-0 scale-95 select-none pointer-events-none'
                      : ''
                  }`}
                >
                  <ImageWrapper
                    src={primaryCover}
                    alt="Post Cover Banner"
                    width={800}
                    isR18={Boolean(post.isR18 && isR18Expanded && user && !isMinorLocked)}
                    className="w-full h-full object-cover object-center select-none"
                    placeholderClassName="w-full h-full"
                  />
                  {hideR18Media && (
                    <div className="absolute inset-0 bg-black/20 flex items-center justify-center p-3 text-center">
                      <span className="bg-red-600/90 text-white text-[10px] font-bold px-2 py-1 rounded-lg shadow border border-red-500 flex items-center gap-1 animate-pulse">
                        {isMinorLocked ? '🛡️ 未满 18 周岁合规保护 · R18 封面已锁定打码' : '🔞 R18 限制级内容已打码'}
                      </span>
                    </div>
                  )}
                  {!post.isR18 && !user && (
                    <div className="absolute inset-0 bg-black/20 flex items-center justify-center p-3 text-center">
                      <span className="bg-indigo-600/95 text-white text-[10px] font-bold px-2 py-1 rounded-lg shadow border border-indigo-500 flex items-center gap-1 animate-pulse">
                        🔒 登录后解锁清晰配图
                      </span>
                    </div>
                  )}
                </div>
              )}
              {galleryImages.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {galleryImages.map((img, idx) => (
                    <div
                      key={`${img.slice(0, 24)}-${idx}`}
                      className={`aspect-video rounded-xl overflow-hidden border border-gray-150/60 bg-gray-50 hover:border-indigo-200 transition-all duration-500 relative ${
                        (hideR18Media || !user)
                          ? 'filter blur-2xl saturate-0 select-none pointer-events-none'
                          : ''
                      }`}
                    >
                      <ImageWrapper
                        src={img}
                        alt={`Gallery index ${idx}`}
                        width={320}
                        isR18={Boolean(post.isR18 && isR18Expanded && user && !isMinorLocked)}
                        className="w-full h-full object-cover object-center"
                        placeholderClassName="w-full h-full"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {/* Article content renderer with R18 gate fold */}
        <div className="py-2 selection:bg-indigo-100" id="reading-content-body">
          {!user ? (
            <div className="space-y-6">
              <MarkdownRenderer content={post.content.substring(0, 180) + '\n\n...'} isR18={Boolean(post.isR18)} />
              
              <div className="my-8 p-6 sm:p-8 border border-indigo-100 bg-gradient-to-br from-indigo-50/50 to-purple-50/20 rounded-3xl text-center space-y-4 shadow-sm" id="guest-login-card">
                <AlertCircle className="h-10 w-10 text-indigo-600 mx-auto animate-pulse" />
                <div className="space-y-1.5">
                  <h4 className="text-sm font-bold text-gray-900 font-display">🔒 精彩内容尚未结束，登录解锁完整作品</h4>
                  <p className="text-xs text-gray-500 leading-relaxed max-w-sm mx-auto">
                    这是一个受版权保护的欲衡阁专栏文章。非登录访客仅能试读博文开头、查看模糊图集和精选评论。
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-3 pt-2">
                  <button
                    onClick={() => onNavigate('login')}
                    className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold rounded-xl transition-all shadow-md shadow-indigo-600/15 cursor-pointer flex items-center gap-1"
                  >
                    <span>立即登录</span>
                    <span>➔</span>
                  </button>
                  <button
                    onClick={() => onNavigate('register')}
                    className="px-6 py-2.5 bg-white hover:bg-gray-50 text-gray-700 border border-gray-250 text-xs font-bold rounded-xl transition-all cursor-pointer shadow-3xs"
                  >
                    免费注册专栏账户
                  </button>
                </div>
              </div>
            </div>
          ) : post.isR18 && isMinorLocked ? (
            <div className="my-8 p-8 border border-amber-200 bg-amber-50/60 rounded-3xl text-center space-y-4 shadow-xs" id="minor-r18-locked-gate">
              <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center">
                <Lock className="h-6 w-6" />
              </div>
              <div className="space-y-1.5">
                <h4 className="text-sm font-bold text-stone-900 flex items-center justify-center gap-1.5">
                  <ShieldAlert className="h-4 w-4 text-amber-600" />
                  <span>未满 18 周岁 · R18 内容已受保护锁定</span>
                </h4>
                <p className="text-xs text-stone-600 leading-relaxed max-w-md mx-auto">
                  根据您的出生日期年龄校验，当前账号处于未成年人健康保护模式，系统已强制屏蔽所有 R18 限制级文章正文与配图，且不可通过临时确认解除限制。
                </p>
              </div>
              <button
                type="button"
                onClick={onBack}
                className="px-6 py-2.5 bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold rounded-xl transition-all shadow-sm cursor-pointer inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>返回专栏广场</span>
              </button>
            </div>
          ) : post.isR18 && !isR18Expanded ? (
            <div className="my-8 p-8 border border-red-250 bg-red-50/50 rounded-3xl text-center space-y-4 shadow-xs" id="r18-content-gate">
              <AlertTriangle className="h-10 w-10 text-red-650 mx-auto animate-bounce" />
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-gray-900">⚠️ 本文包含 R18 限制级敏感内容</h4>
                <p className="text-xs text-gray-500 leading-relaxed max-w-md mx-auto">
                  此文章已被作者或管理员标记为限制级内容，请确认您已年满 18 周岁，且处于适宜且安全的私人阅读环境中。
                </p>
              </div>
              <button
                onClick={() => {
                  setIsR18Expanded(true);
                  setShowR18Warning(false);
                }}
                className="px-6 py-2.5 bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold rounded-xl transition-all shadow-md shadow-red-600/20 cursor-pointer font-sans"
              >
                确认展开内容 ➔
              </button>
            </div>
          ) : showContentGate ? (
            <div className="space-y-6">
              <div className="relative">
                <MarkdownRenderer content={post.content.substring(0, Math.max(120, Math.floor(post.content.length * 0.15))) + '\n\n...'} isR18={Boolean(post.isR18)} />
                <div className="absolute bottom-0 left-0 right-0 h-24 bg-gradient-to-t from-white to-transparent pointer-events-none" />
              </div>
              
              <div className="my-8 p-6 sm:p-8 border border-amber-200 bg-gradient-to-br from-amber-50/50 to-orange-50/20 rounded-3xl text-center space-y-4 shadow-sm" id="level-gate-card">
                <Award className="h-10 w-10 text-amber-500 mx-auto animate-bounce" />
                <div className="space-y-1.5">
                  <h4 className="text-sm font-bold text-gray-900 font-display">🔒 本文为高级别同好专属作品 (Lv.{requiredLevel})</h4>
                  <p className="text-xs text-gray-600 leading-relaxed max-w-md mx-auto">
                    您当前的同好阅读等级为 <span className="font-bold text-indigo-600">Lv.{userLevel}</span>。为了保持高凝聚力的深度圈层氛围，本篇佳作对等级不足的读者开启了10%-20%试读限制。
                  </p>
                </div>
                
                <div className="bg-white/80 p-4 rounded-2xl border border-amber-100 max-w-sm mx-auto text-left space-y-2">
                  <span className="text-[9px] font-bold text-amber-800 uppercase tracking-wider block">⚡ 快速升级攻略：</span>
                  <ul className="text-[10px] text-gray-500 space-y-1.5 list-disc pl-4">
                    <li><b>深度沉浸</b>：阅读其他同人佳作（<b>每累计满5分钟升1级</b>！）</li>
                    <li><b>热心互动</b>：给喜爱的作品点赞、参与每日打卡、发表精选评论。</li>
                    <li><b>当前经验进度</b>：您已累计深读 <span className="font-mono text-xs font-bold text-indigo-600">{totalReadingMinutes}</span> 分钟。</li>
                  </ul>
                </div>
              </div>
            </div>
          ) : (
            <MarkdownRenderer content={post.content} isR18={Boolean(post.isR18)} />
          )}
        </div>

        {/* Appreciation like footer section */}
        <div className="flex flex-col items-center justify-center pt-10 pb-4 border-t border-gray-50 mt-10">
          <button
            onClick={handleLike}
            disabled={!user || liking}
            className={`flex items-center gap-2.5 px-6 py-3.5 rounded-full transition-all text-sm font-semibold shadow-sm focus:outline-none ${isAlreadyLiked ? 'bg-red-50 text-red-500 scale-105 border border-red-100' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'} active:scale-95 disabled:opacity-50`}
          >
            <Heart className={`h-5 w-5 ${isAlreadyLiked ? 'fill-red-500 text-red-500 animate-pulse' : 'text-gray-500'}`} />
            <span>{isAlreadyLiked ? '已赞赏该博文' : '赞赏文章'}</span>
            <span className="bg-white/80 backdrop-blur px-2 py-0.5 rounded-full text-xs min-w-[20px] shadow-inner text-gray-800">
              {post.likes || 0}
            </span>
          </button>
          <p className="text-[10px] text-gray-400 mt-2.5 font-medium">每位签约读者对单篇文章只能点赞或取消一次</p>
        </div>

        {/* Series Navigation and Directory Segment */}
        {post && post.seriesId && seriesChapters.length > 0 && (
          <div className="mt-8 pt-8 border-t border-gray-100 space-y-6">
            {/* Previous / Next Chapter Navigation */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Previous Chapter */}
              {prevChapter ? (
                <button
                  onClick={() => onSelectPost?.(prevChapter.id)}
                  className="flex flex-col items-start p-4 bg-white border border-gray-150/80 rounded-xl text-left hover:border-indigo-300 hover:bg-indigo-50/10 transition-all cursor-pointer group shadow-3xs"
                >
                  <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider group-hover:text-indigo-500 transition-colors flex items-center gap-1">
                    ← 上一篇 (第 {prevChapter.seriesOrder || currentChapterIndex} 篇)
                  </span>
                  <span className="text-xs font-bold text-gray-800 mt-1 line-clamp-1 group-hover:text-indigo-950">
                    {prevChapter.title}
                  </span>
                </button>
              ) : (
                <div className="flex flex-col items-start p-4 bg-gray-50/50 border border-dashed border-gray-200 rounded-xl text-left select-none opacity-60">
                  <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                    ← 上一篇
                  </span>
                  <span className="text-xs font-medium text-gray-450 mt-1">
                    已经是本系列第一篇
                  </span>
                </div>
              )}

              {/* Next Chapter */}
              {nextChapter ? (
                <button
                  onClick={() => onSelectPost?.(nextChapter.id)}
                  className="flex flex-col items-end p-4 bg-white border border-gray-150/80 rounded-xl text-right hover:border-indigo-300 hover:bg-indigo-50/10 transition-all cursor-pointer group shadow-3xs"
                >
                  <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider group-hover:text-indigo-500 transition-colors flex items-center gap-1">
                    下一篇 (第 {nextChapter.seriesOrder || (currentChapterIndex + 2)} 篇) →
                  </span>
                  <span className="text-xs font-bold text-gray-800 mt-1 line-clamp-1 group-hover:text-indigo-950">
                    {nextChapter.title}
                  </span>
                </button>
              ) : (
                <div className="flex flex-col items-end p-4 bg-gray-50/50 border border-dashed border-gray-200 rounded-xl text-right select-none opacity-60">
                  <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                    下一篇 →
                  </span>
                  <span className="text-xs font-medium text-gray-450 mt-1">
                    已经是本系列最后一篇
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </motion.article>
        {/* Author Note Card ("作者的话") */}
        {!isFocusMode &&
          postAuthorProfile &&
          !postAuthorProfile.isDeactivated &&
          postAuthorProfile.status !== 'deactivated' &&
          !(isR18FilterEnabledForUser(user) && isR18AuthorTag(postAuthorProfile)) &&
          (postAuthorProfile.role === 'author' || postAuthorProfile.role === 'owner') &&
          (postAuthorProfile.updatePlan || postAuthorProfile.authorSchedule) && (
            <div className="mt-8">
              <AuthorNoteCard
                compact
                authorName={postAuthorProfile.username || post.authorName}
                authorTag={postAuthorProfile.authorTag}
                authorSchedule={postAuthorProfile.authorSchedule}
                updatePlan={postAuthorProfile.updatePlan}
                theme={postAuthorProfile.authorNoteTheme}
              />
            </div>
          )}

          {/* Reader Interactive Hub */}
        {!isFocusMode && (
          <div className="mt-10 bg-white border border-gray-200/70 rounded-3xl p-5 sm:p-6 shadow-sm text-left" id="reader-interaction-hub">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-gray-100 pb-4 mb-6">
              <div className="space-y-1">
                <h3 className="font-display font-bold text-gray-950 text-base flex items-center gap-2">
                  <Sparkles className="h-4.5 w-4.5 text-indigo-600 animate-pulse" />
                  <span>读者交流互动中心</span>
                </h3>
                <p className="text-[11px] text-gray-450">名品探索、精选短评、作者解答与专栏探讨</p>
              </div>
              
              {/* Apple-Style Segmented Tab Header */}
              <div className="flex items-center gap-1 overflow-x-auto scrollbar-none bg-gray-50 p-1.5 rounded-2xl border border-gray-200/50 max-w-full lg:max-w-md shrink-0">
                {[
                  { id: 'recommendations', label: '为您推荐', icon: Sparkles, count: tagMatchedPosts.length + authorPosts.length + guessYouLikePosts.length },
                  { id: 'reviews', label: '精选短评', icon: Star, count: shortReviews.length },
                  { id: 'qa', label: '问作者 Q&A', icon: User, count: authorQuestions.length },
                  { id: 'comments', label: '读者探讨', icon: MessageSquare, count: comments.length }
                ].map((tab) => {
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id as any)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                        isActive
                          ? 'bg-white text-indigo-600 shadow-3xs border border-gray-150'
                          : 'text-gray-500 hover:text-gray-900 hover:bg-gray-100/50'
                      }`}
                    >
                      <Icon className={`h-3.5 w-3.5 ${isActive ? 'text-indigo-600' : 'text-gray-400'}`} />
                      <span>{tab.label}</span>
                      {tab.count > 0 && (
                        <span className={`text-[9px] px-1.5 py-0.2 rounded-md font-bold ${
                          isActive 
                            ? 'bg-indigo-50 text-indigo-600 border border-indigo-100/30' 
                            : 'bg-gray-200/60 text-gray-500'
                        }`}>
                          {tab.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Active Tab Content Area */}
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-6"
            >
              {activeTab === 'recommendations' && (
                <div className="space-y-6 animate-in fade-in duration-300">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {/* Tag matched posts */}
                    {tagMatchedPosts.length > 0 ? (
                      <div className="space-y-3 bg-gray-50/50 border border-gray-100 p-4 rounded-2xl">
                        <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                          <h4 className="font-display font-bold text-gray-800 text-xs flex items-center gap-1.5">
                            <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                            <span>同类题材佳作</span>
                          </h4>
                          <span className="text-[9px] text-indigo-600 font-bold bg-indigo-50 px-1.5 py-0.5 rounded-md">同人题材</span>
                        </div>
                        <div className="space-y-2">
                          {tagMatchedPosts.slice(0, 3).map((rPost) => (
                            <div
                              key={rPost.id}
                              onClick={() => onSelectPost?.(rPost.id)}
                              className="group bg-white border border-gray-150/75 rounded-xl p-2 hover:border-indigo-300 hover:shadow-3xs cursor-pointer transition-all flex gap-3 text-left items-center"
                            >
                              <img
                                src={rPost.coverImage || rPost.images?.[0] || 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=120&q=80'}
                                alt={rPost.title}
                                className="w-9 h-9 rounded-lg object-cover group-hover:scale-105 transition-transform shrink-0 border border-gray-100"
                                referrerPolicy="no-referrer"
                              />
                              <div className="min-w-0 flex-1">
                                <h5 className="font-display font-bold text-xs text-gray-900 group-hover:text-indigo-600 transition-colors truncate">
                                  {rPost.title}
                                </h5>
                                <p className="text-[10px] text-gray-450 truncate">作者: {rPost.authorName}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3 bg-gray-50/30 border border-gray-100 p-4 rounded-2xl flex flex-col justify-center items-center text-center">
                        <Sparkles className="h-5 w-5 text-gray-300 animate-pulse" />
                        <span className="text-[10px] text-gray-400">
                          {loadingRecommendations ? '同题材佳作加载中...' : '暂无同题材佳作'}
                        </span>
                      </div>
                    )}

                    {/* Same Author more works */}
                    {authorPosts.length > 0 ? (
                      <div className="space-y-3 bg-gray-50/50 border border-gray-100 p-4 rounded-2xl">
                        <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                          <h4 className="font-display font-bold text-gray-800 text-xs flex items-center gap-1.5">
                            <User className="h-3.5 w-3.5 text-emerald-500" />
                            <span>作者其他连载</span>
                          </h4>
                          <span className="text-[9px] text-emerald-600 font-bold bg-emerald-50 px-1.5 py-0.5 rounded-md">本专栏</span>
                        </div>
                        <div className="space-y-2">
                          {authorPosts.slice(0, 3).map((rPost) => (
                            <div
                              key={rPost.id}
                              onClick={() => onSelectPost?.(rPost.id)}
                              className="group bg-white border border-gray-150/75 rounded-xl p-2 hover:border-emerald-300 hover:shadow-3xs cursor-pointer transition-all flex gap-3 text-left items-center"
                            >
                              <img
                                src={rPost.coverImage || rPost.images?.[0] || 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=120&q=80'}
                                alt={rPost.title}
                                className="w-9 h-9 rounded-lg object-cover group-hover:scale-105 transition-transform shrink-0 border border-gray-100"
                                referrerPolicy="no-referrer"
                              />
                              <div className="min-w-0 flex-1">
                                <h5 className="font-display font-bold text-xs text-gray-900 group-hover:text-emerald-600 transition-colors truncate">
                                  {rPost.title}
                                </h5>
                                <p className="text-[10px] text-gray-450 truncate">❤️ {rPost.likes || 0} 赞赏点</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3 bg-gray-50/30 border border-gray-100 p-4 rounded-2xl flex flex-col justify-center items-center text-center">
                        <User className="h-5 w-5 text-gray-300" />
                        <span className="text-[10px] text-gray-400">
                          {loadingRecommendations ? '作者作品加载中...' : '暂无作者的其他连载'}
                        </span>
                      </div>
                    )}

                    {/* Guess you like posts */}
                    {guessYouLikePosts.length > 0 ? (
                      <div className="space-y-3 bg-gray-50/50 border border-gray-100 p-4 rounded-2xl">
                        <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                          <h4 className="font-display font-bold text-gray-800 text-xs flex items-center gap-1.5">
                            <BookOpen className="h-3.5 w-3.5 text-purple-500" />
                            <span>猜你喜欢</span>
                          </h4>
                          <span className="text-[9px] text-purple-600 font-bold bg-purple-50 px-1.5 py-0.5 rounded-md">全站最热</span>
                        </div>
                        <div className="space-y-2">
                          {guessYouLikePosts.slice(0, 3).map((rPost) => (
                            <div
                              key={rPost.id}
                              onClick={() => onSelectPost?.(rPost.id)}
                              className="group bg-white border border-gray-150/75 rounded-xl p-2 hover:border-purple-300 hover:shadow-3xs cursor-pointer transition-all flex gap-3 text-left items-center"
                            >
                              <img
                                src={rPost.coverImage || rPost.images?.[0] || 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=120&q=80'}
                                alt={rPost.title}
                                className="w-9 h-9 rounded-lg object-cover group-hover:scale-105 transition-transform shrink-0 border border-gray-100"
                                referrerPolicy="no-referrer"
                              />
                              <div className="min-w-0 flex-1">
                                <h5 className="font-display font-bold text-xs text-gray-900 group-hover:text-purple-600 transition-colors truncate">
                                  {rPost.title}
                                </h5>
                                <p className="text-[10px] text-gray-450 truncate">作者: {rPost.authorName}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3 bg-gray-50/30 border border-gray-100 p-4 rounded-2xl flex flex-col justify-center items-center text-center">
                        <BookOpen className="h-5 w-5 text-gray-300 animate-pulse" />
                        <span className="text-[10px] text-gray-400">
                          {loadingRecommendations ? '热文推荐加载中...' : '暂无热门推荐作品'}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'reviews' && (
                <div className="space-y-5 animate-in fade-in duration-300">
                  {/* Submit Short Review Form */}
                  {user ? (
                    <form onSubmit={handleSubmitReview} className="bg-gray-50 border border-gray-150 p-4 rounded-2xl space-y-3 shadow-3xs max-w-2xl mx-auto">
                      <div className="flex items-center justify-between text-xs font-bold text-gray-700">
                        <span>✍️ 留下您的精彩微评 / 读后感</span>
                        <span className="text-[10px] text-gray-400">当前字数：{newReview.length}/200</span>
                      </div>
                      <textarea
                        value={newReview}
                        onChange={(e) => setNewReview(e.target.value.slice(0, 200))}
                        placeholder="畅言您对本章节的读后感或对CP的短评（200字以内，支持无障碍复制与发表）..."
                        rows={2}
                        maxLength={200}
                        className="allow-paste w-full block rounded-xl border border-gray-200 p-3 text-xs text-gray-850 placeholder-gray-400 bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500 shadow-inner"
                      />
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={!newReview.trim() || reviewSubmitting}
                          className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-200 text-white font-bold rounded-xl text-xs transition-all shadow-3xs cursor-pointer flex items-center gap-1"
                        >
                          {reviewSubmitting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                          <span>发表短评</span>
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="text-center py-6 bg-gray-50 border border-dashed border-gray-150 rounded-2xl max-w-2xl mx-auto">
                      <p className="text-xs text-gray-500">请先登录后再发表读后感与精彩短评。</p>
                    </div>
                  )}

                  {/* Short Reviews List */}
                  {shortReviews.length === 0 ? (
                    <div className="text-center py-10 text-gray-400 text-xs italic bg-gray-50/50 rounded-2xl border border-dashed border-gray-200 max-w-2xl mx-auto">
                      还没有读者发表过短评。写下您的第一条微评，抢占沙发吧！
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-4xl mx-auto">
                      {shortReviews.map((review) => {
                        const isPostAuthor = user && post && user.uid === post.authorId;
                        return (
                          <div
                            key={review.id}
                            className={`relative bg-white rounded-2xl p-4 border transition-all flex flex-col justify-between gap-3 ${
                              review.isFeatured
                                ? 'border-amber-200/80 shadow-3xs bg-gradient-to-br from-amber-500/5 to-amber-600/5'
                                : 'border-gray-150 shadow-3xs hover:border-gray-250'
                            }`}
                          >
                            {/* Featured pin badge */}
                            {review.isFeatured && (
                              <div className="absolute top-3 right-3 flex items-center gap-0.5 bg-gradient-to-r from-amber-500 to-amber-600 text-white text-[8px] font-extrabold px-1.5 py-0.5 rounded-full shadow-3xs">
                                <Star className="h-2 w-2 fill-white" />
                                <span>作者精选</span>
                              </div>
                            )}

                            <div className="space-y-2">
                              <div className="flex items-center gap-2">
                                {review.avatar ? (
                                  <img
                                    src={getDisplayImageUrl(review.avatar, {
                                      fallback: DEFAULT_AVATAR_FALLBACK_URL,
                                      width: 80,
                                      height: 80,
                                      crop: 'fill',
                                      quality: 'auto:good',
                                    })}
                                    alt={review.username}
                                    className="h-5.5 w-5.5 rounded-full object-cover border border-gray-100"
                                    referrerPolicy="no-referrer"
                                  />
                                ) : (
                                  <div className="h-5.5 w-5.5 rounded-full bg-indigo-50 text-indigo-500 flex items-center justify-center text-[10px] font-bold">
                                    {review.username.charAt(0)}
                                  </div>
                                )}
                                <div>
                                  <span className="text-xs font-bold text-gray-850 block leading-tight">{review.username}</span>
                                  <span className="text-[8px] text-gray-400 font-mono block leading-tight">{new Date(review.createdAt).toLocaleDateString()}</span>
                                </div>
                              </div>

                              <p className="text-xs text-gray-600 leading-relaxed italic pr-6 whitespace-pre-wrap text-left relative">
                                <span className="text-gray-300 font-serif text-lg absolute -left-2 -top-1">“</span>
                                <span className="pl-2">{review.content}</span>
                                <span className="text-gray-300 font-serif text-lg">”</span>
                              </p>
                            </div>

                            {/* Author action for Pin / Feature */}
                            {isPostAuthor && (
                              <div className="flex justify-end pt-2 border-t border-gray-100">
                                <button
                                  type="button"
                                  onClick={() => handleToggleFeatureReview(review.id, review.isFeatured)}
                                  className={`px-2.5 py-1 rounded-lg text-[9px] font-bold transition-all flex items-center gap-1 cursor-pointer border ${
                                    review.isFeatured
                                      ? 'bg-amber-100 text-amber-700 border-amber-200 hover:bg-amber-200'
                                      : 'bg-gray-50 text-gray-500 border-gray-200 hover:bg-amber-50 hover:text-amber-600'
                                  }`}
                                >
                                  <Star className={`h-3 w-3 ${review.isFeatured ? 'fill-amber-500 text-amber-600' : ''}`} />
                                  <span>{review.isFeatured ? '取消精选' : '推荐至短评墙'}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'qa' && (
                <div className="space-y-5 animate-in fade-in duration-300 max-w-2xl mx-auto">
                  {/* Ask Question Form */}
                  {user ? (
                    <form onSubmit={handleAskQuestion} className="bg-gray-50 border border-gray-150 p-4 rounded-2xl space-y-3 shadow-3xs">
                      <div className="flex items-center justify-between text-xs font-bold text-emerald-700">
                        <span>设定、连载探讨（作者提笔亲答）</span>
                        <span className="text-[10px] text-gray-400">当前字数：{newQuestion.length}/150</span>
                      </div>
                      <textarea
                        value={newQuestion}
                        onChange={(e) => setNewQuestion(e.target.value.slice(0, 150))}
                        placeholder="在这里写下您的设定提问，作者看到后会亲笔答复哟（150字以内）..."
                        rows={2}
                        maxLength={150}
                        className="allow-paste w-full block rounded-xl border border-gray-200 p-3 text-xs text-gray-850 placeholder-gray-400 bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500 shadow-inner"
                      />
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={!newQuestion.trim() || questionSubmitting}
                          className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-gray-200 text-white font-bold rounded-xl text-xs transition-all shadow-3xs cursor-pointer flex items-center gap-1"
                        >
                          {questionSubmitting ? <Loader2 className="h-3 w-3 animate-spin" /> : <MessageSquare className="h-3.5 w-3.5" />}
                          <span>发送提问</span>
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="text-center py-6 bg-gray-50 border border-dashed border-gray-150 rounded-2xl">
                      <p className="text-xs text-gray-500">请先登录后再进行提问咨询。</p>
                    </div>
                  )}

                  {/* Questions List */}
                  {authorQuestions.length === 0 ? (
                    <div className="text-center py-10 text-gray-400 text-xs italic bg-gray-50/50 rounded-2xl border border-dashed border-gray-200">
                      还没有读者在此发起过提问。留下对主角设定的疑惑吧！
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {authorQuestions.map((qa) => {
                        const isPostAuthor = user && post && user.uid === post.authorId;
                        const isAnsweringThis = answeringQuestionId === qa.id;
                        
                        return (
                          <div key={qa.id} className="bg-white rounded-2xl border border-gray-150 p-4 shadow-3xs space-y-3 relative overflow-hidden text-left">
                            <div className="flex items-start gap-3">
                              <span className="flex items-center justify-center w-5 h-5 rounded-lg bg-amber-50 text-amber-600 font-extrabold text-[10px] shrink-0 mt-0.5">
                                问
                              </span>
                              <div className="space-y-1 text-xs text-left min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-gray-850">{qa.username}</span>
                                  <span className="text-[8px] text-gray-450 font-mono">{new Date(qa.createdAt).toLocaleDateString()}</span>
                                </div>
                                <p className="text-gray-700 font-medium leading-relaxed">{qa.question}</p>
                              </div>
                            </div>

                            {/* Author's Answer */}
                            {qa.answer ? (
                              <div className="bg-emerald-50/25 border border-emerald-100/50 rounded-xl p-3.5 flex items-start gap-3 ml-6 text-left">
                                <span className="flex items-center justify-center w-5 h-5 rounded-lg bg-emerald-100 text-emerald-700 font-extrabold text-[10px] shrink-0 mt-0.5">
                                  答
                                </span>
                                <div className="space-y-1 text-xs min-w-0 flex-1 text-left">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-bold text-emerald-850">作者回复</span>
                                    <span className="text-[8px] bg-emerald-100 text-emerald-700 px-1 py-0.2 rounded font-semibold font-mono scale-90">VERIFIED</span>
                                  </div>
                                  <p className="text-gray-600 leading-relaxed text-left">{qa.answer}</p>
                                </div>
                              </div>
                            ) : (
                              <div className="ml-8 flex items-center justify-between pt-1">
                                <span className="text-[9px] text-gray-400 font-medium bg-gray-50 px-2.5 py-1 rounded-md flex items-center gap-1.5">
                                  <Loader2 className="h-2.5 w-2.5 animate-spin text-indigo-400" />
                                  <span>静待作者亲临答复中...</span>
                                </span>
                                
                                {isPostAuthor && !isAnsweringThis && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAnsweringQuestionId(qa.id);
                                      setNewAnswer('');
                                    }}
                                    className="px-3 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 hover:text-indigo-700 rounded-lg text-[9px] font-bold transition-all border border-indigo-100/30 cursor-pointer"
                                  >
                                    ✍️ 亲笔答复
                                  </button>
                                )}
                              </div>
                            )}

                            {isPostAuthor && isAnsweringThis && (
                              <div className="ml-8 p-3.5 bg-indigo-50/30 border border-indigo-100 rounded-xl space-y-2.5">
                                <textarea
                                  value={newAnswer}
                                  onChange={(e) => setNewAnswer(e.target.value)}
                                  placeholder="请提笔写下您的官方回复..."
                                  rows={2}
                                  className="allow-paste w-full block rounded-xl border border-indigo-200 p-2.5 text-xs text-gray-800 placeholder-gray-400 bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                                />
                                <div className="flex items-center justify-end gap-1.5 text-[10px]">
                                  <button
                                    type="button"
                                    onClick={() => setAnsweringQuestionId(null)}
                                    className="px-2.5 py-1 bg-white hover:bg-gray-50 text-gray-500 rounded-lg font-bold border border-gray-200 cursor-pointer"
                                  >
                                    取消
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleAnswerQuestion(qa.id)}
                                    disabled={!newAnswer.trim() || answerSubmitting}
                                    className="px-3.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-bold transition-all shadow-3xs cursor-pointer"
                                  >
                                    {answerSubmitting ? '发布中...' : '发送答复'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'comments' && (
                <div className="space-y-5 animate-in fade-in duration-300 max-w-2xl mx-auto">
                  {/* Comment input form */}
                  {user ? (
                    <form onSubmit={handleSubmitComment} className="space-y-3 bg-gray-50 p-4 rounded-2xl border border-gray-150 shadow-3xs">
                      <div className="flex items-center justify-between text-xs font-bold text-indigo-700">
                        <span>参与专栏读者大探讨</span>
                        <span className="text-[10px] text-gray-400">支持Markdown排版与文本拷贝</span>
                      </div>
                      <textarea
                        value={newCommentText}
                        onChange={(e) => setNewCommentText(e.target.value)}
                        placeholder="写下您的共鸣、见解或针对文章排版的建言（500字以内）..."
                        rows={3}
                        maxLength={500}
                        required
                        className="allow-paste w-full rounded-xl border border-gray-200 p-3 text-xs text-gray-850 placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 bg-white shadow-inner"
                      />
                      <div className="flex justify-between items-center text-[10px] text-gray-400">
                        <span>请友好理性探讨，共同维护温暖小栈环境。</span>
                        <button
                          type="submit"
                          disabled={submittingComment || !newCommentText.trim()}
                          className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold shadow-3xs hover:shadow transition-all cursor-pointer disabled:opacity-50"
                        >
                          {submittingComment ? '发表中...' : '提交评论'}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="text-center p-6 bg-gray-50 border border-dashed border-gray-150 rounded-2xl">
                      <p className="text-xs text-gray-500">请先登录账号后再参与专栏文章评论噢。</p>
                    </div>
                  )}

                  {/* Comments list */}
                  {comments.length === 0 ? (
                    <div className="text-center py-10 bg-gray-50/50 border border-dashed border-gray-200 rounded-2xl">
                      <p className="text-xs text-gray-400 font-medium">暂无评论，快来做第一个发表见解的人吧！</p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {comments.map((comment) => {
                        const isAuthorOfPost = user && post.authorId === user.uid;
                        const isOwnerOfSite = user && user.role === 'owner';
                        const canReply = isAuthorOfPost || isOwnerOfSite;

                        return (
                          <div key={comment.id} className="bg-white p-4 rounded-2xl border border-gray-150 shadow-3xs space-y-3 text-left">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2.5">
                                <img
                                  src={getDisplayImageUrl(comment.avatar, {
                                    fallback: DEFAULT_AVATAR_FALLBACK_URL,
                                    width: 96,
                                    height: 96,
                                    crop: 'fill',
                                    quality: 'auto:good',
                                  })}
                                  alt={comment.username}
                                  className="h-7 w-7 rounded-full object-cover border border-gray-100"
                                  referrerPolicy="no-referrer"
                                />
                                <div className="text-left">
                                  <span className="text-xs font-bold text-gray-950 block leading-tight">{comment.username}</span>
                                  <span className="text-[8px] text-gray-400 font-mono block leading-tight">
                                    {new Date(comment.createdAt).toLocaleDateString()}
                                  </span>
                                </div>
                              </div>

                              {canReply && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReplyingCommentId(comment.id);
                                    setReplyText('');
                                  }}
                                  className="text-[10px] text-indigo-600 hover:underline font-bold"
                                >
                                  回复
                                </button>
                              )}
                            </div>

                            <p className="text-xs text-gray-700 leading-relaxed pl-0.5 text-left">{comment.content}</p>

                            {/* Render nested replies if exist */}
                            {comment.replies && comment.replies.length > 0 && (
                              <div className="mt-2 pl-3 border-l-2 border-indigo-100 space-y-1.5 bg-indigo-50/20 p-2 rounded-r-xl text-left">
                                {comment.replies.map((reply) => (
                                  <div key={reply.id} className="space-y-0.5 text-left">
                                    <div className="flex items-center gap-1">
                                      <span className="text-[10px] font-bold text-indigo-700">作者「{reply.authorName}」回复：</span>
                                      <span className="text-[8px] text-gray-450 font-mono">
                                        {new Date(reply.createdAt).toLocaleDateString()}
                                      </span>
                                    </div>
                                    <p className="text-xs text-gray-600 leading-relaxed">{reply.content}</p>
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Author reply textbox */}
                            {replyingCommentId === comment.id && (
                              <div className="mt-2.5 p-3 bg-zinc-50 border border-zinc-200 rounded-xl space-y-2">
                                <h5 className="text-[10px] font-bold text-gray-700 text-left">回复读者评论：</h5>
                                <input
                                  type="text"
                                  placeholder="输入您的回复内容..."
                                  value={replyText}
                                  onChange={(e) => setReplyText(e.target.value)}
                                  className="allow-paste w-full rounded-lg border border-gray-200 p-2 text-xs text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 bg-white"
                                />
                                <div className="flex justify-end gap-2 text-[10px]">
                                  <button
                                    type="button"
                                    onClick={() => setReplyingCommentId(null)}
                                    className="px-2.5 py-1 text-gray-500 hover:bg-gray-100 rounded"
                                  >
                                    取消
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleAddReply(comment.id)}
                                    disabled={!replyText.trim()}
                                    className="px-3 py-1 bg-indigo-600 text-white rounded font-semibold text-[10px] cursor-pointer"
                                  >
                                    确认回复
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </motion.div>
          </div>
        )}

      {/* Share Card Modal */}
      <ShareCardModal
        isOpen={showShareCardModal}
        onClose={() => setShowShareCardModal(false)}
        post={post}
      />

      {/* Abuse Report Modal */}
      {showReportModal && (
        <div className="fixed inset-0 bg-zinc-950/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <form onSubmit={handleReportSubmit} className="bg-white rounded-3xl max-w-md w-full border border-gray-100 p-6 sm:p-8 shadow-2xl space-y-6">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-rose-50 rounded-2xl text-rose-600">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-gray-900 font-display">举报不当/敏感文章</h3>
                <p className="text-xs text-gray-400">此举报会同步至系统后台进行人工审核。</p>
              </div>
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5 relative">
                <label className="text-xs font-bold text-gray-700">举报主要原因</label>
                
                {/* Custom select trigger */}
                <button
                  type="button"
                  onClick={() => setReasonDropdownOpen(!reasonDropdownOpen)}
                  className="w-full flex items-center justify-between rounded-xl border border-gray-200 py-3 px-4 text-xs text-gray-800 bg-white hover:bg-gray-50/50 focus:outline-none focus:ring-2 focus:ring-indigo-100/50 transition-all font-medium text-left cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    {reportReason === '引战' && <span>💥 引战</span>}
                    {reportReason === 'R18内容但无加入R18标签' && <span>🔞 R18内容但无加入R18标签</span>}
                    {reportReason === '非R18博文图片带有R18图片' && <span>🖼️ 非R18博文图片带有R18图片</span>}
                  </span>
                  <ChevronDown className={`h-4 w-4 text-gray-400 transition-transform duration-200 ${reasonDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {/* Dropdown popup overlay */}
                {reasonDropdownOpen && (
                  <>
                    <div 
                      className="fixed inset-0 z-10" 
                      onClick={() => setReasonDropdownOpen(false)} 
                    />
                    <div className="absolute left-0 right-0 mt-1.5 bg-white border border-gray-100 rounded-2xl shadow-xl z-20 overflow-hidden divide-y divide-gray-50/50 animate-in fade-in slide-in-from-top-1.5 duration-150">
                      {[
                        { value: '引战', label: '引战 💥', desc: '故意挑起群体冲突、侮辱或带有节奏引战倾向。' },
                        { value: 'R18内容但无加入R18标签', label: 'R18内容但无加入R18标签 🔞', desc: '博文正文包含R18敏感内容，但未正确设置或缺失R18文章标签。' },
                        { value: '非R18博文图片带有R18图片', label: '非R18博文图片带有R18图片 🖼️', desc: '博文虽未标记R18，但在插图、封面配图中含有R18敏感内容。' }
                      ].map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => {
                            setReportReason(option.value);
                            setReasonDropdownOpen(false);
                          }}
                          className={`w-full flex items-start gap-3 p-3.5 text-left hover:bg-gray-50/70 transition-colors cursor-pointer ${
                            reportReason === option.value ? 'bg-indigo-50/20' : ''
                          }`}
                        >
                          <div className={`mt-0.5 rounded-full p-1 ${
                            reportReason === option.value ? 'bg-indigo-100 text-indigo-600' : 'bg-gray-50 text-gray-400'
                          }`}>
                            <Check className={`h-3.5 w-3.5 transition-opacity ${
                              reportReason === option.value ? 'opacity-100' : 'opacity-0'
                            }`} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <span className={`block text-xs font-bold ${
                              reportReason === option.value ? 'text-indigo-600' : 'text-gray-800'
                            }`}>
                              {option.label}
                            </span>
                            <span className="block text-[10px] text-gray-400 font-medium leading-normal mt-0.5">
                              {option.desc}
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-gray-700">详细描述补充 (选填)</label>
                <textarea
                  value={reportDetails}
                  onChange={(e) => setReportDetails(e.target.value)}
                  placeholder="请详细描述该博文或配图存在的违规问题..."
                  rows={3}
                  className="allow-paste block w-full rounded-xl border border-gray-200 p-3 text-xs text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                />
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowReportModal(false)}
                className="flex-1 py-3 px-4 bg-gray-50 hover:bg-gray-100 text-gray-700 font-bold rounded-2xl text-xs transition-colors border border-gray-100"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={submittingReport}
                className="flex-1 py-3 px-4 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-2xl text-xs transition-colors flex items-center justify-center gap-1.5"
              >
                {submittingReport ? '正在提交...' : '确认举报'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Toast Notification Banner */}
      {toastMessage && (
        <div className="fixed top-6 left-1/2 -translate-x-1/2 z-50 shadow-xl" id="custom-toast">
          <div className={`flex items-center gap-2 px-5 py-3 rounded-full border text-xs font-bold ${
            toastMessage.type === 'success' 
              ? 'bg-emerald-50 border-emerald-100 text-emerald-800' 
              : 'bg-rose-50 border-rose-100 text-rose-800'
          }`}>
            {toastMessage.type === 'success' ? (
              <CheckCircle className="h-4 w-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
            )}
            <span>{toastMessage.text}</span>
            <button onClick={() => setToastMessage(null)} className="ml-2 hover:opacity-75">
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* Custom Delete Confirmation Modal */}
      {showDeleteModal && (
        <div className="fixed inset-0 bg-zinc-950/40 backdrop-blur-xs flex items-center justify-center p-4 z-50" id="delete-confirm-modal">
          <div className="bg-white rounded-3xl max-w-md w-full border border-gray-100 p-6 sm:p-8 shadow-2xl space-y-6">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-rose-50 rounded-2xl text-rose-600">
                <Trash2 className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-bold text-gray-900 font-display">确认永久删除文章吗？</h3>
                <p className="text-xs text-gray-450 uppercase font-mono font-semibold tracking-wider">Dangerous Action</p>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-gray-500">
              您正在请求永久删除文章 <span className="font-semibold text-gray-850 text-rose-650">「{post?.title}」</span>。此操作会将文章从数据库服务器永久移除，相关的赞赏、喜欢及排版记录也会彻底消失，且不可恢复。
            </p>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setShowDeleteModal(false)}
                className="flex-1 py-3 px-4 bg-gray-50 hover:bg-gray-100 text-gray-700 font-bold rounded-2xl text-xs transition-colors border border-gray-100 flex items-center justify-center cursor-pointer disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={executeDelete}
                className="flex-1 py-3 px-4 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-2xl text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-rose-600/10 disabled:opacity-50"
              >
                {deleting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在删除...
                  </>
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5" />
                    确认永久删除
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* R18 Content Warning Modal */}
      {showR18Warning && post?.isR18 && !isR18Expanded && !isMinorLocked && (
        <div className="fixed inset-0 bg-black/90 backdrop-blur-md flex items-center justify-center p-4 z-50 animate-fade-in" id="r18-warning-modal">
          <div className="bg-zinc-950 border border-red-900 rounded-3xl max-w-md w-full p-6 sm:p-8 shadow-2xl space-y-6 text-center text-white">
            <div className="flex flex-col items-center gap-3">
              <div className="p-4 bg-red-950/50 border border-red-800 rounded-full text-red-500 animate-pulse">
                <AlertCircle className="h-10 w-10" />
              </div>
              <div className="space-y-1">
                <h3 className="text-xl font-extrabold text-red-500 font-display tracking-tight">🔞 限制级敏感内容提示</h3>
                <p className="text-[10px] text-red-400 font-semibold tracking-wider uppercase font-mono">Restricted Content Warning (R18)</p>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-zinc-300">
              您当前请求阅读的文章 <span className="font-semibold text-red-400">「{post?.title}」</span> 已被作者或管理员标记为包含限制级或敏感不适宜内容（R18）。
              根据平台准则，您必须年满 <span className="font-bold text-red-500 text-sm">18 周岁</span> 方可继续浏览。
            </p>

            <div className="p-3 bg-red-950/20 border border-red-950 rounded-xl text-[10px] text-zinc-400 leading-relaxed text-left">
              ⚠️ 打码说明：在未点击下方“确认年满18岁并继续阅读”前，文章内的所有配图、封面等均保持高度马赛克模糊状态。
            </div>

            {/* Options to skip warning in future */}
            <div className="space-y-2.5 pt-1 text-left bg-zinc-900/40 p-3 rounded-xl border border-zinc-800/50">
              <label className="flex items-start gap-2 text-xs text-zinc-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={dismissToday}
                  onChange={(e) => {
                    setDismissToday(e.target.checked);
                    if (e.target.checked) setDismissPermanent(false);
                  }}
                  className="mt-0.5 rounded border-zinc-700 bg-zinc-900 text-red-600 focus:ring-red-500 focus:ring-offset-zinc-950 accent-red-600"
                />
                <span className="font-semibold text-zinc-300 hover:text-white transition-colors">今天不再提醒此警告 (24小时内)</span>
              </label>
              <label className="flex items-start gap-2 text-xs text-zinc-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={dismissPermanent}
                  onChange={(e) => {
                    setDismissPermanent(e.target.checked);
                    if (e.target.checked) setDismissToday(false);
                  }}
                  className="mt-0.5 rounded border-zinc-700 bg-zinc-900 text-red-600 focus:ring-red-500 focus:ring-offset-zinc-950 accent-red-600"
                />
                <span className="font-semibold text-zinc-300 hover:text-white transition-colors">不再提醒永久有效 (永久关闭提示)</span>
              </label>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                type="button"
                onClick={onBack}
                className="flex-1 py-2.5 px-4 bg-zinc-850 hover:bg-zinc-800 text-zinc-300 font-bold rounded-xl text-xs transition-colors border border-zinc-700 flex items-center justify-center cursor-pointer"
              >
                返回
              </button>
              <button
                type="button"
                onClick={() => {
                  if (dismissToday) {
                    const todayStr = new Date().toLocaleDateString();
                    safeLocalStorage.setItem('r18_warning_dismiss_date', todayStr);
                  } else if (dismissPermanent) {
                    safeLocalStorage.setItem('r18_warning_dismiss_permanent', 'true');
                  }
                  setIsR18Expanded(true);
                  setShowR18Warning(false);
                }}
                className="flex-1 py-2.5 px-4 bg-red-600 hover:bg-red-500 text-white font-extrabold rounded-xl text-xs transition-colors flex items-center justify-center gap-1 cursor-pointer shadow-lg shadow-red-900/30 font-display"
              >
                我已年满18岁，继续
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Floating control bar during Focus Mode */}
      {isFocusMode && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 animate-fade-in bg-white/95 backdrop-blur-md border border-gray-150 p-2 rounded-full shadow-lg">
          <button
            onClick={() => {
              onToggleFocusMode?.(false);
              onBack();
            }}
            className="p-2 text-gray-500 hover:text-gray-800 hover:bg-gray-100 rounded-full transition-all cursor-pointer flex items-center justify-center"
            title="返回博文列表"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="w-px h-4 bg-gray-200" />
          <button
            onClick={() => onToggleFocusMode?.(false)}
            className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-1.5 rounded-full font-bold text-xs cursor-pointer transition-all hover:scale-102 flex-row shrink-0"
            title="退出沉浸阅读模式"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>退出沉浸</span>
          </button>
        </div>
      )}
      {/* Google Drive Authorization & Backup Modal */}
      {showDriveAuthModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-md w-full border border-gray-100 shadow-xl space-y-6 text-left">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-indigo-50 text-indigo-600 rounded-2xl">
                <Cloud className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-gray-900">连接您的 Google Drive</h3>
                <p className="text-xs text-gray-400 font-medium">安全备份您的文学创作</p>
              </div>
            </div>
            <p className="text-xs sm:text-sm text-gray-600 leading-relaxed font-medium">
              备份需要您授权连接自己的 Google 账户。应用将在您的云端硬盘中自动创建一个专属的 <span className="font-bold text-gray-900">「欲衡阁专栏备份」</span> 文件夹，并将该作品以格式精美的 Markdown 文本文件安全备份。
            </p>
            <div className="bg-amber-50 border border-amber-100 rounded-2xl p-4 text-[11px] text-amber-800 leading-normal font-semibold">
              🔒 安全保障：本系统仅申请 <code className="bg-amber-100/60 px-1 py-0.5 rounded font-mono">drive.file</code> 最小功能权限，意味着系统只能对由其自身创建的文件拥有管理权限，绝对无法访问或修改您在云端硬盘中的其他任何私人文件。
            </div>
            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setShowDriveAuthModal(false)}
                className="flex-1 py-2.5 px-4 bg-gray-50 hover:bg-gray-100 text-gray-700 font-bold rounded-xl text-xs transition-all border border-gray-100 cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={async () => {
                  setShowDriveAuthModal(false);
                  setBackingUpToDrive(true);
                  try {
                    const token = await connectGoogleDrive();
                    const folderId = await searchOrCreateFolder(token);
                    await backupPostToDrive(token, post!, folderId);
                    setToastMessage({
                      type: 'success',
                      text: '🎉 Google Drive 授权并备份成功！已安全存于您的云端。'
                    });
                  } catch (err: any) {
                    setToastMessage({
                      type: 'error',
                      text: `连接并备份失败: ${err.message || err}`
                    });
                  } finally {
                    setBackingUpToDrive(false);
                    setTimeout(() => setToastMessage(null), 4000);
                  }
                }}
                className="flex-1 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs transition-all shadow-sm shadow-indigo-600/15 flex items-center justify-center gap-2 cursor-pointer"
              >
                {backingUpToDrive ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '授权并备份'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Smart TTS Player Control Bar */}
      <AnimatePresence>
      {isTtsActive && (
        <motion.div
          initial={{ opacity: 0, y: 24, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.97 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className="fixed bottom-4 sm:bottom-6 left-1/2 -translate-x-1/2 w-[calc(100%-1.5rem)] max-w-md bg-zinc-950/95 text-white backdrop-blur-md rounded-2xl shadow-2xl z-[90] border border-zinc-800/80 p-3.5 sm:p-4 flex flex-col gap-3 font-sans pb-safe"
        >
          <div className="flex items-center justify-between">
            {/* Left Status */}
            <div className="flex items-center gap-2">
              <div className="relative flex items-center justify-center w-8 h-8 rounded-full bg-indigo-500/10">
                <Headphones className={`h-4 w-4 text-indigo-400 ${isPlaying && !audioLoading ? 'animate-bounce' : ''}`} />
                {isPlaying && !audioLoading && (
                  <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-indigo-50"></span>
                  </span>
                )}
              </div>
              <div className="flex flex-col">
                <span className="text-[11px] font-bold text-zinc-400 tracking-wide uppercase">
                  {isWebSpeechMode ? "系统免费朗读" : "AI 智能朗读专栏"}
                </span>
                <span className="text-[10px] font-bold text-indigo-400">第 {currentParagraphIndex + 1} / {ttsParagraphs.length} 段</span>
              </div>
            </div>

            {/* Middle Controls */}
            <div className="flex items-center gap-3">
              <button
                onClick={handlePrevParagraph}
                disabled={currentParagraphIndex === 0}
                className="p-1.5 text-zinc-400 hover:text-white disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                title="上一段"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>

              {audioLoading ? (
                <div className="flex items-center justify-center w-9 h-9 rounded-full bg-indigo-600 text-white shadow-md">
                  <Loader2 className="h-4 w-4 animate-spin" />
                </div>
              ) : isPlaying ? (
                <button
                  onClick={handlePauseTts}
                  className="flex items-center justify-center w-9 h-9 rounded-full bg-zinc-800 hover:bg-zinc-700 text-white shadow-md transition-all active:scale-95 cursor-pointer"
                  title="暂停"
                >
                  <Pause className="h-4.5 w-4.5 fill-white text-white" />
                </button>
              ) : (
                <button
                  onClick={handleResumeTts}
                  className="flex items-center justify-center w-9 h-9 rounded-full bg-indigo-600 hover:bg-indigo-50 text-white shadow-md transition-all active:scale-95 cursor-pointer"
                  title="播放"
                >
                  <Play className="h-4.5 w-4.5 fill-white text-white ml-0.5" />
                </button>
              )}

              <button
                onClick={handleNextParagraph}
                disabled={currentParagraphIndex === ttsParagraphs.length - 1}
                className="p-1.5 text-zinc-400 hover:text-white disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                title="下一段"
              >
                <ChevronRight className="h-5 w-5" />
              </button>

              <button
                onClick={handleStopTts}
                className="p-1.5 text-zinc-400 hover:text-rose-500 transition-colors cursor-pointer"
                title="停止并退出朗读"
              >
                <Square className="h-4 w-4 fill-current" />
              </button>
            </div>

            {/* Right Tools */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setShowTtsSettings(true)}
                className="p-1.5 text-zinc-400 hover:text-white transition-colors cursor-pointer"
                title="声线与语调设置"
              >
                <Settings className="h-4 w-4" />
              </button>
              <button
                onClick={handleStopTts}
                className="p-1.5 text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                title="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Scrolling Paragraph Subtitle Section */}
          <div className="text-zinc-200 text-xs leading-relaxed text-center px-3 py-2 bg-zinc-900 border border-zinc-800 rounded-xl min-h-[48px] font-sans italic flex items-center justify-center select-none">
            {audioLoading ? (
              <span className="text-indigo-400 font-bold animate-pulse flex items-center gap-1.5">
                <Sparkles className="h-3 w-3 animate-spin text-indigo-400" />
                正在智能调配语气并载入语音中...
              </span>
            ) : (
              ttsParagraphs[currentParagraphIndex] || "（空白段落）"
            )}
          </div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Voice & Speech Options Settings Modal */}
      <AnimatePresence>
      {showTtsSettings && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs font-sans"
          onClick={() => setShowTtsSettings(false)}
        >
          <motion.div
            initial={{ opacity: 0, y: 32 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-zinc-900 rounded-t-3xl sm:rounded-3xl p-5 sm:p-8 max-w-md w-full border border-gray-100 dark:border-zinc-800 shadow-2xl space-y-5 text-left max-h-[85dvh] overflow-y-auto pb-safe"
          >
            <div className="flex items-center justify-between border-b border-gray-100 dark:border-zinc-800 pb-3">
              <div className="flex items-center gap-2">
                <Settings className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
                <h3 className="text-base font-bold text-gray-900 dark:text-white">智能朗读声线设置</h3>
              </div>
              <button
                onClick={() => setShowTtsSettings(false)}
                className="p-1 rounded-full hover:bg-gray-100 dark:hover:bg-zinc-800 text-gray-400 dark:text-zinc-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Engine Selection Toggle */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-gray-505 dark:text-zinc-400 uppercase tracking-wide">
                朗读引擎 (Speech Engine)
              </label>
              <div className="grid grid-cols-2 gap-2 bg-gray-50 dark:bg-zinc-850 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setForceLocalSpeech(true)}
                  className={`py-2 px-3 rounded-lg text-xs font-bold text-center transition-all cursor-pointer ${
                    forceLocalSpeech
                      ? 'bg-white dark:bg-zinc-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                      : 'text-gray-500 hover:text-gray-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                  }`}
                >
                  系统原生免费朗读
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!isOnline) {
                      setToastMessage({ type: 'error', text: '您当前处于离线状态，无法切换至云端 AI 朗读。' });
                      setTimeout(() => setToastMessage(null), 3000);
                      return;
                    }
                    setForceLocalSpeech(false);
                  }}
                  className={`py-2 px-3 rounded-lg text-xs font-bold text-center transition-all cursor-pointer ${
                    !forceLocalSpeech
                      ? 'bg-white dark:bg-zinc-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                      : 'text-gray-500 hover:text-gray-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                  } ${!isOnline ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  云端 AI 智能朗读
                </button>
              </div>
              <p className="text-[10px] text-gray-400 dark:text-zinc-500 leading-relaxed font-semibold">
                {forceLocalSpeech 
                  ? '💡 原生朗读使用您系统内置的 Web Speech API。完全免费、秒速响应、且完全支持离线阅读！' 
                  : '✨ 云端智能使用 Gemini 语音模型，支持极致真实的人性化呼吸、娇喘及语调，需要网络连接。'}
              </p>
            </div>

            {forceLocalSpeech ? (
              /* Local Speech API Settings */
              <div className="space-y-4 pt-1 animate-fade-in">
                {/* Voice Select */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-gray-500 dark:text-zinc-400 uppercase tracking-wide">
                    系统内置声线 (System Voice)
                  </label>
                  <select
                    value={selectedLocalVoiceURI}
                    onChange={(e) => setSelectedLocalVoiceURI(e.target.value)}
                    className="w-full bg-white dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 rounded-xl px-3 py-2.5 text-xs font-bold text-gray-805 dark:text-zinc-200 focus:outline-none focus:ring-1 focus:ring-indigo-500 shadow-sm cursor-pointer"
                  >
                    {localVoices.length === 0 ? (
                      <option value="">
                        {voicesChecked ? '未检测到可用系统声线（可切换云端 AI 朗读）' : '默认系统声线 (正在载入...)'}
                      </option>
                    ) : (
                      localVoices.map((v, idx) => (
                        <option key={`${v.voiceURI || 'voice'}-${v.name}-${idx}`} value={v.voiceURI}>
                          {v.name} ({v.lang})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                {/* Speech Rate Slider */}
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center text-xs font-bold text-gray-505 dark:text-zinc-400">
                    <span className="uppercase tracking-wide">语速调节 (Speech Rate)</span>
                    <span className="text-indigo-600 dark:text-indigo-400 font-mono">{speechRate.toFixed(1)}x</span>
                  </div>
                  <input
                    type="range"
                    min="0.5"
                    max="2.5"
                    step="0.1"
                    value={speechRate}
                    onChange={(e) => setSpeechRate(parseFloat(e.target.value))}
                    className="w-full h-1.5 bg-gray-100 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-indigo-600 dark:accent-indigo-400"
                  />
                  <div className="flex justify-between text-[9px] text-gray-400 dark:text-zinc-500 font-bold px-0.5">
                    <span>0.5x (极慢)</span>
                    <span>1.0x (正常)</span>
                    <span>1.8x (快速)</span>
                    <span>2.5x (极快)</span>
                  </div>
                </div>

                {/* Speech Pitch Slider */}
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center text-xs font-bold text-gray-505 dark:text-zinc-400">
                    <span className="uppercase tracking-wide">音高调节 (Speech Pitch)</span>
                    <span className="text-indigo-600 dark:text-indigo-400 font-mono">{speechPitch.toFixed(1)}</span>
                  </div>
                  <input
                    type="range"
                    min="0.5"
                    max="2.0"
                    step="0.1"
                    value={speechPitch}
                    onChange={(e) => setSpeechPitch(parseFloat(e.target.value))}
                    className="w-full h-1.5 bg-gray-100 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-indigo-600 dark:accent-indigo-400"
                  />
                  <div className="flex justify-between text-[9px] text-gray-400 dark:text-zinc-500 font-bold px-0.5">
                    <span>0.5 (低沉)</span>
                    <span>1.0 (标准)</span>
                    <span>1.5 (高亢)</span>
                    <span>2.0 (极高)</span>
                  </div>
                </div>
              </div>
            ) : (
              /* Cloud Gemini API Settings (Existing Settings) */
              <div className="space-y-4 pt-1 animate-fade-in font-sans">
                {/* Voice Select */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-gray-500 dark:text-zinc-400 uppercase tracking-wide">声线定制 (Voice Select)</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: 'Zephyr', name: '温和男声 (Zephyr)', desc: '磁性暖男音' },
                      { id: 'Kore', name: '柔和女声 (Kore)', desc: '甜美知性音' },
                      { id: 'Puck', name: '活泼女声 (Puck)', desc: '元气少女音' },
                      { id: 'Charon', name: '沉稳男声 (Charon)', desc: '成熟大叔音' },
                      { id: 'Fenrir', name: '沙哑男声 (Fenrir)', desc: '野性烟嗓音' },
                    ].map(v => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setSelectedVoice(v.id)}
                        className={`flex flex-col items-start p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                          selectedVoice === v.id
                            ? 'bg-indigo-50 border-indigo-600 text-indigo-900 dark:bg-indigo-950/40 dark:border-indigo-400 dark:text-indigo-200'
                            : 'bg-white border-gray-200 hover:bg-gray-50 text-gray-800 dark:bg-zinc-850 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800'
                        }`}
                      >
                        <span className="text-xs font-bold">{v.name}</span>
                        <span className="text-[10px] text-gray-400 dark:text-zinc-500 mt-0.5">{v.desc}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Tone Style Select */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-gray-500 dark:text-zinc-400 uppercase tracking-wide">情感基调 (Tone Style)</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: 'calm', name: '平静讲述', desc: '舒缓娓娓道来' },
                      { id: 'warm', name: '温柔深情', desc: '饱含细腻情感' },
                      { id: 'passionate', name: '激情澎湃', desc: '戏剧张力十足' },
                      { id: 'whispering', name: '轻柔私语', desc: '气音带娇喘 R18 🔞' },
                    ].map(t => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSelectedToneStyle(t.id)}
                        className={`flex flex-col items-start p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                          selectedToneStyle === t.id
                            ? 'bg-indigo-50 border-indigo-600 text-indigo-900 dark:bg-indigo-950/40 dark:border-indigo-400 dark:text-indigo-200'
                            : 'bg-white border-gray-200 hover:bg-gray-50 text-gray-800 dark:bg-zinc-850 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800'
                        }`}
                      >
                        <span className="text-xs font-bold">{t.name}</span>
                        <span className="text-[10px] text-gray-400 dark:text-zinc-500 mt-0.5">{t.desc}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Gasp & Voice Tuning */}
                <div className="p-3.5 bg-gray-50 dark:bg-zinc-850/50 rounded-2xl border border-gray-100 dark:border-zinc-800/60 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Sparkles className="h-4 w-4 text-indigo-500 animate-pulse" />
                      <span className="text-xs font-bold text-gray-900 dark:text-white">智能语气与娇喘增强</span>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={enableGaspEnhancement}
                        onChange={(e) => setEnableGaspEnhancement(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-9 h-5 bg-gray-200 dark:bg-zinc-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-indigo-600"></div>
                    </label>
                  </div>
                  <p className="text-[10px] text-gray-400 dark:text-zinc-500 leading-relaxed font-semibold">
                    开启后，系统将自动利用大语言模型预识别段落中的特殊标点、符号（如「~」、「♥」）及叹息与微喘，重构为极致逼真的有声小说配音节奏，非常适合限制级同人读物。
                  </p>
                </div>
              </div>
            )}

            <button
              onClick={() => setShowTtsSettings(false)}
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs transition-colors cursor-pointer text-center"
            >
              应用配置并返回
            </button>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
}
