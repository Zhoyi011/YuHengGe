import React, { useState, useEffect, useRef } from 'react';
import { mapRowToMessage, supabase } from '../lib/supabase';
import * as supabaseDb from '../lib/supabaseDb';
import { AppUser, Message } from '../types';
import { ArrowLeft, Loader2, Send, MessageSquare, BellOff } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { showAppToast } from '../utils/toast';
import { getCachedUserProfilesByIds, getCachedUsersForMessaging } from '../utils/dataCache';
import { DEFAULT_AVATAR_FALLBACK_URL, getDisplayImageUrl } from '../utils/cloudinary';
import { useOverlayBackHandler } from '../utils/backNavigation';

interface MessagesProps {
  user: AppUser | null;
  onNavigate: (route: string) => void;
  recipientId?: string | null; // Pre-select chat recipient from other pages
  onBack?: () => void;
}

interface ChatThread {
  otherUserId: string;
  otherUserName: string;
  otherUserAvatar: string;
  lastMessageText: string;
  lastMessageTime: string;
  unreadCount: number;
}

export default function Messages({ user, onNavigate, recipientId, onBack }: MessagesProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThreadUserId, setActiveThreadUserId] = useState<string | null>(recipientId || null);
  const [activeThreadUser, setActiveThreadUser] = useState<{ id: string; name: string; avatar: string } | null>(null);
  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isSilent, setIsSilent] = useState(false);
  const [availableUsers, setAvailableUsers] = useState<AppUser[]>([]);
  const [showNewChatDropdown, setShowNewChatDropdown] = useState(false);
  const [newChatSearch, setNewChatSearch] = useState('');
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );

  useEffect(() => {
    const onResize = () => setIsMobileViewport(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useOverlayBackHandler(showNewChatDropdown, () => setShowNewChatDropdown(false), {
    closeOnEscape: true,
  });
  useOverlayBackHandler(
    isMobileViewport && Boolean(activeThreadUserId),
    () => {
      setActiveThreadUserId(null);
      setActiveThreadUser(null);
    },
    { closeOnEscape: false }
  );

  const chatBottomRef = useRef<HTMLDivElement | null>(null);
  const markingReadSendersRef = useRef<Set<string>>(new Set());
  const receivedMapRef = useRef<Map<string, Message>>(new Map());
  const sentMapRef = useRef<Map<string, Message>>(new Map());

  const syncMergedMessages = () => {
    const merged = new Map<string, Message>([...receivedMapRef.current, ...sentMapRef.current]);
    const myMsgs = Array.from(merged.values());
    myMsgs.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    setMessages(myMsgs);
  };

  // 1. Fetch cached bounded users list for initiating new chats
  useEffect(() => {
    const uid = user?.uid;
    if (!uid) return;
    let cancelled = false;
    getCachedUsersForMessaging(uid)
      .then((list) => {
        if (!cancelled) {
          setAvailableUsers(list);
        }
      })
      .catch((err) => {
        console.error("Failed to load users for messaging:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  // 2. Scoped initial fetch + lightweight Supabase Realtime ONLY for messages involving current user
  useEffect(() => {
    const uid = user?.uid;
    if (!uid) {
      receivedMapRef.current.clear();
      sentMapRef.current.clear();
      setMessages([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    receivedMapRef.current.clear();
    sentMapRef.current.clear();

    Promise.all([
      supabaseDb.getInboxMessages(uid, 100),
      supabaseDb.getSentMessages(uid, 100),
    ])
      .then(([inbox, sent]) => {
        if (cancelled) return;
        inbox.forEach((m) => receivedMapRef.current.set(m.id, m));
        sent.forEach((m) => sentMapRef.current.set(m.id, m));
        syncMergedMessages();
      })
      .catch((err) => {
        console.error("Failed to load messages:", err);
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    const channel = supabase
      .channel(`messages_user_${uid}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'messages',
          filter: `recipient_id=eq.${uid}`,
        },
        (payload) => {
          if (cancelled) return;
          if (payload.eventType === 'DELETE') {
            const oldId = String((payload.old as any)?.id || '');
            if (oldId) receivedMapRef.current.delete(oldId);
          } else if (payload.new) {
            const msg = mapRowToMessage(payload.new as Record<string, any>);
            receivedMapRef.current.set(msg.id, msg);
          }
          syncMergedMessages();
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'messages',
          filter: `sender_id=eq.${uid}`,
        },
        (payload) => {
          if (cancelled) return;
          if (payload.eventType === 'DELETE') {
            const oldId = String((payload.old as any)?.id || '');
            if (oldId) sentMapRef.current.delete(oldId);
          } else if (payload.new) {
            const msg = mapRowToMessage(payload.new as Record<string, any>);
            sentMapRef.current.set(msg.id, msg);
          }
          syncMergedMessages();
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [user?.uid]);

  // 3. Aggregate messages into chat threads
  useEffect(() => {
    if (!user) {
      setThreads([]);
      return;
    }

    const threadMap: { [key: string]: Message[] } = {};

    messages.forEach((msg) => {
      const otherId = msg.senderId === user.uid ? msg.recipientId : msg.senderId;
      if (!threadMap[otherId]) {
        threadMap[otherId] = [];
      }
      threadMap[otherId].push(msg);
    });

    const list: ChatThread[] = Object.keys(threadMap).map((otherId) => {
      const msgs = threadMap[otherId];
      const lastMsg = msgs[msgs.length - 1];
      const isSender = lastMsg.senderId === user.uid;
      const unreadCount = msgs.filter(m => m.recipientId === user.uid && !m.read).length;

      return {
        otherUserId: otherId,
        otherUserName: isSender ? lastMsg.recipientName : lastMsg.senderName,
        otherUserAvatar: isSender ? (lastMsg.recipientAvatar || '') : (lastMsg.senderAvatar || ''),
        lastMessageText: lastMsg.body || lastMsg.content || '',
        lastMessageTime: lastMsg.createdAt,
        unreadCount
      };
    });

    // Sort threads by latest message time
    list.sort((a, b) => new Date(b.lastMessageTime).getTime() - new Date(a.lastMessageTime).getTime());
    setThreads(list);

    // If pre-selected recipient is defined but not in the thread list, load their detail
    if (activeThreadUserId && !activeThreadUser) {
      const matchedThread = list.find(t => t.otherUserId === activeThreadUserId);
      if (matchedThread) {
        setActiveThreadUser({
          id: matchedThread.otherUserId,
          name: matchedThread.otherUserName,
          avatar: matchedThread.otherUserAvatar
        });
      } else {
        const fetchTargetUser = async () => {
          try {
            const profiles = await getCachedUserProfilesByIds([activeThreadUserId]);
            const profile = profiles[activeThreadUserId];
            if (profile) {
              setActiveThreadUser({
                id: activeThreadUserId,
                name: profile.username,
                avatar: profile.avatar || ''
              });
            }
          } catch (e) {
            console.error("Failed to load chat target info:", e);
          }
        };
        void fetchTargetUser();
      }
    }
  }, [messages, activeThreadUserId, activeThreadUser, user]);

  // Mark active chat messages as Read via atomic Supabase RPC
  useEffect(() => {
    const uid = user?.uid;
    if (!uid || !activeThreadUserId) return;

    const hasUnread = messages.some(
      m => m.senderId === activeThreadUserId && m.recipientId === uid && !m.read
    );

    if (hasUnread && !markingReadSendersRef.current.has(activeThreadUserId)) {
      markingReadSendersRef.current.add(activeThreadUserId);
      supabaseDb
        .markMessagesReadFromSender(activeThreadUserId)
        .then(() => {
          receivedMapRef.current.forEach((msg, id) => {
            if (msg.senderId === activeThreadUserId && msg.recipientId === uid && !msg.read) {
              receivedMapRef.current.set(id, { ...msg, read: true });
            }
          });
          syncMergedMessages();
        })
        .catch((e) => {
          console.error("Failed to mark messages as read:", e);
        })
        .finally(() => {
          markingReadSendersRef.current.delete(activeThreadUserId);
        });
    }

    setTimeout(() => {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 100);
  }, [activeThreadUserId, messages, user?.uid]);

  const handleSelectThread = (thread: ChatThread) => {
    setActiveThreadUserId(thread.otherUserId);
    setActiveThreadUser({
      id: thread.otherUserId,
      name: thread.otherUserName,
      avatar: thread.otherUserAvatar
    });
  };

  const handleStartChatWithUser = (target: AppUser) => {
    setActiveThreadUserId(target.uid);
    setActiveThreadUser({
      id: target.uid,
      name: target.username,
      avatar: target.avatar || ''
    });
    setShowNewChatDropdown(false);
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !activeThreadUser || !text.trim() || isSending) return;

    if (user.isMuted) {
      showAppToast("您已被管理员禁言，无法发送私人来信。如有疑问请联系客服/站长。", "warning");
      return;
    }

    setIsSending(true);
    try {
      const created = await supabaseDb.sendMessage({
        senderId: user.uid,
        senderName: user.username,
        senderAvatar: user.avatar || '',
        recipientId: activeThreadUser.id,
        recipientName: activeThreadUser.name,
        recipientAvatar: activeThreadUser.avatar,
        body: text.trim(),
        read: false,
        isSilent: isSilent,
      });

      sentMapRef.current.set(created.id, created);
      syncMergedMessages();
      setText('');

      if (!isSilent) {
        try {
          await supabaseDb.createNotification({
            recipientId: activeThreadUser.id,
            senderId: user.uid,
            senderName: user.username,
            senderAvatar: user.avatar || '',
            type: 'private_message',
            title: '收到新的私人来信',
            body: `用户「${user.username}」给您发了一条私信: "${(created.body || '').slice(0, 30)}..."`,
            read: false,
            createdAt: new Date().toISOString(),
          });
        } catch (_) {}
      } else {
        setIsSilent(false);
      }
    } catch (err) {
      console.error("Failed to send message:", err);
      showAppToast("发送失败，请稍后重试", "error");
    } finally {
      setIsSending(false);
    }
  };

  const activeMessages = messages.filter(
    m => (m.senderId === user?.uid && m.recipientId === activeThreadUserId) ||
         (m.senderId === activeThreadUserId && m.recipientId === user?.uid)
  );

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-6 py-5 sm:py-8 text-left">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5 sm:mb-8">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => {
              if (isMobileViewport && activeThreadUserId) {
                setActiveThreadUserId(null);
                setActiveThreadUser(null);
                return;
              }
              if (onBack) {
                onBack();
              } else {
                onNavigate('home');
              }
            }}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center p-2 rounded-xl bg-white border border-gray-100 text-gray-500 hover:text-gray-700 transition-colors shadow-sm cursor-pointer shrink-0"
            title="返回上一页"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold font-display text-gray-900 flex items-center gap-2">
              <MessageSquare className="h-5 w-5 sm:h-6 sm:w-6 text-indigo-600 shrink-0" />
              <span className="truncate">我的私人来信</span>
            </h1>
            <p className="text-xs text-gray-500 mt-0.5 line-clamp-2">
              与喜爱的博主或热心读者畅快倾谈，尊重交流，收获友谊。
            </p>
          </div>
        </div>

        {/* Start New Chat Button */}
        <div className="relative shrink-0">
          <button
            onClick={() => {
              setShowNewChatDropdown(!showNewChatDropdown);
              setNewChatSearch('');
            }}
            className="px-4 py-2.5 bg-indigo-600 text-white hover:bg-indigo-500 rounded-xl text-xs font-semibold shadow-2xs hover:shadow transition-all cursor-pointer whitespace-nowrap"
          >
            发起新私信 +
          </button>

          <AnimatePresence>
          {showNewChatDropdown && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setShowNewChatDropdown(false)} />
              <motion.div
                initial={{ opacity: 0, y: 8, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6, scale: 0.96 }}
                transition={{ duration: 0.16 }}
                className="absolute right-0 mt-2 w-[calc(100vw-2rem)] sm:w-72 max-w-xs bg-white rounded-2xl border border-gray-100 shadow-xl z-40 p-3 space-y-2.5 flex flex-col text-left"
              >
                <span className="block text-[10px] font-bold text-gray-400 uppercase tracking-wider font-sans">
                  搜索收信人 (请输入用户名或邮箱)
                </span>
                
                <input
                  type="text"
                  autoFocus
                  placeholder="输入关键字搜索..."
                  value={newChatSearch}
                  onChange={(e) => setNewChatSearch(e.target.value)}
                  className="allow-paste w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs text-gray-850 placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />

                <div className="max-h-56 overflow-y-auto divide-y divide-gray-50/50">
                  {!newChatSearch.trim() ? (
                    <div className="py-6 text-center text-xs text-gray-400 italic">
                      请输入对方名称进行精确搜索 🔍
                    </div>
                  ) : (() => {
                    const matched = availableUsers.filter(u => 
                      u.username.toLowerCase().includes(newChatSearch.toLowerCase()) ||
                      u.email.toLowerCase().includes(newChatSearch.toLowerCase())
                    );
                    if (matched.length === 0) {
                      return (
                        <div className="py-6 text-center text-xs text-rose-500 font-medium">
                          未找到匹配的用户 ❌
                        </div>
                      );
                    }
                    return matched.map((u) => (
                      <button
                        key={u.uid}
                        onClick={() => {
                          handleStartChatWithUser(u);
                          setShowNewChatDropdown(false);
                        }}
                        className="w-full flex items-center gap-2.5 py-2 px-1 rounded-xl hover:bg-gray-50 transition-colors text-left text-xs text-gray-850 cursor-pointer"
                      >
                        <img
                          src={getDisplayImageUrl(u.avatar, {
                            fallback: DEFAULT_AVATAR_FALLBACK_URL,
                            width: 96,
                            height: 96,
                            crop: 'fill',
                            quality: 'auto:good',
                          })}
                          alt={u.username}
                          className="h-7 w-7 rounded-full object-cover border border-gray-100 shrink-0"
                          referrerPolicy="no-referrer"
                        />
                        <div className="min-w-0 flex-1">
                          <span className="font-bold block truncate text-xs text-gray-900">{u.username}</span>
                          <span className="text-[9px] text-gray-400 block truncate font-mono">{u.email}</span>
                        </div>
                      </button>
                    ));
                  })()}
                </div>
              </motion.div>
            </>
          )}
          </AnimatePresence>
        </div>
      </div>

      <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden grid grid-cols-1 md:grid-cols-3 h-[calc(100dvh-215px)] min-h-[420px] max-h-[760px]">
        {/* Left pane: Threads list */}
        <div className={`border-r border-gray-100 flex flex-col h-full bg-zinc-50/20 ${activeThreadUserId ? 'hidden md:flex' : 'flex'}`}>
          <div className="p-4 border-b border-gray-100 bg-white">
            <h3 className="text-xs font-bold text-gray-900 tracking-wider uppercase font-display">会话列表</h3>
          </div>

          <div className="overflow-y-auto flex-1 divide-y divide-gray-50">
            {loading ? (
              <div className="py-12 text-center">
                <Loader2 className="h-6 w-6 animate-spin text-indigo-600 mx-auto" />
                <span className="text-[11px] text-gray-400 mt-2 font-medium block">加载中...</span>
              </div>
            ) : threads.length === 0 ? (
              <div className="py-16 text-center text-gray-400">
                <MessageSquare className="h-8 w-8 text-gray-300 mx-auto mb-2" />
                <p className="text-xs font-semibold">暂无私信记录</p>
                <p className="text-[10px] text-gray-300 mt-1">右上角发起一封信给对方吧！</p>
              </div>
            ) : (
              threads.map((thread) => {
                const isActive = thread.otherUserId === activeThreadUserId;
                return (
                  <div
                    key={thread.otherUserId}
                    onClick={() => handleSelectThread(thread)}
                    className={`p-3.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                      isActive ? 'bg-indigo-50/40 border-l-3 border-indigo-600' : 'hover:bg-gray-50/50 bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <img
                        src={getDisplayImageUrl(thread.otherUserAvatar, {
                          fallback: DEFAULT_AVATAR_FALLBACK_URL,
                          width: 112,
                          height: 112,
                          crop: 'fill',
                          quality: 'auto:good',
                        })}
                        alt={thread.otherUserName}
                        className="h-9 w-9 rounded-full object-cover border border-gray-100 shrink-0"
                        referrerPolicy="no-referrer"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-xs text-gray-900 truncate">
                            {thread.otherUserName}
                          </span>
                          <span className="text-[9px] text-gray-400 font-medium shrink-0 font-mono">
                            {new Date(thread.lastMessageTime).toLocaleDateString()}
                          </span>
                        </div>
                        <p className="text-[11px] text-gray-500 truncate font-medium">
                          {thread.lastMessageText}
                        </p>
                      </div>
                    </div>

                    {thread.unreadCount > 0 && (
                      <span className="bg-rose-600 text-white text-[9px] font-bold rounded-full h-4 min-w-4 px-1 flex items-center justify-center shrink-0">
                        {thread.unreadCount}
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right pane: Chat dialog */}
        <div className={`md:col-span-2 flex flex-col h-full bg-white relative ${activeThreadUserId ? 'flex' : 'hidden md:flex'}`}>
          {activeThreadUser ? (
            <>
              {/* Active Header */}
              <div className="p-4 border-b border-gray-100 flex items-center gap-3 bg-zinc-50/10">
                <button
                  type="button"
                  onClick={() => {
                    setActiveThreadUserId(null);
                    setActiveThreadUser(null);
                  }}
                  className="p-1.5 rounded-lg text-gray-500 hover:text-gray-700 hover:bg-gray-100 transition-colors md:hidden mr-1 cursor-pointer"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <img
                  src={getDisplayImageUrl(activeThreadUser.avatar, {
                    fallback: DEFAULT_AVATAR_FALLBACK_URL,
                    width: 112,
                    height: 112,
                    crop: 'fill',
                    quality: 'auto:good',
                  })}
                  alt={activeThreadUser.name}
                  className="h-9 w-9 rounded-full object-cover border border-gray-100 shrink-0"
                  referrerPolicy="no-referrer"
                />
                <div>
                  <h4 className="font-bold text-xs text-gray-900 font-display">{activeThreadUser.name}</h4>
                  <span className="text-[9.5px] text-gray-400 font-medium">私密加密会话线路连接良好</span>
                </div>
              </div>

              {/* Chat timeline */}
              <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-gray-50/50 scrollbar-thin">
                {activeMessages.length === 0 ? (
                  <div className="text-center py-20 text-gray-400">
                    <MessageSquare className="h-8 w-8 text-gray-300 mx-auto mb-2" />
                    <p className="text-xs">与 {activeThreadUser.name} 开始了第一条私信。</p>
                    <p className="text-[10px] text-gray-300 mt-1">发个友好的招呼吧！</p>
                  </div>
                ) : (
                  activeMessages.map((msg) => {
                    const isMyMsg = msg.senderId === user?.uid;
                    return (
                      <motion.div
                        key={msg.id}
                        initial={{ opacity: 0, y: 6, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        transition={{ duration: 0.16 }}
                        className={`flex gap-2.5 sm:gap-3 max-w-[88%] sm:max-w-[82%] ${isMyMsg ? 'ml-auto flex-row-reverse' : 'mr-auto'}`}
                      >
                        <img
                          src={getDisplayImageUrl(msg.senderAvatar, {
                            fallback: DEFAULT_AVATAR_FALLBACK_URL,
                            width: 96,
                            height: 96,
                            crop: 'fill',
                            quality: 'auto:good',
                          })}
                          alt={msg.senderName}
                          className="h-7 w-7 rounded-full object-cover border border-gray-100 shrink-0"
                          referrerPolicy="no-referrer"
                        />
                        <div className="space-y-1">
                          <div className={`p-3 rounded-2xl text-xs font-semibold leading-relaxed break-words shadow-3xs relative ${
                            isMyMsg
                              ? 'bg-indigo-600 text-white rounded-tr-none'
                              : 'bg-white text-gray-800 border border-gray-100 rounded-tl-none'
                          }`}>
                            {msg.body}

                            {/* Silent message indicator */}
                            {msg.isSilent && (
                              <span className="absolute -top-1.5 -right-1.5 bg-gray-100 text-gray-500 rounded-full p-0.5 border border-gray-200 text-[8px] flex items-center justify-center scale-90" title="临时/静音消息（无系统提醒）">
                                <BellOff className="h-2 w-2" />
                              </span>
                            )}
                          </div>
                          <span className={`block text-[8px] text-gray-400 font-mono font-medium flex items-center gap-1 ${isMyMsg ? 'justify-end text-right' : 'justify-start text-left'}`}>
                            {msg.isSilent && <span className="text-[8px] text-zinc-400 flex items-center gap-0.5"><BellOff className="h-2 w-2" /> 临时</span>}
                            <span>{new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          </span>
                        </div>
                      </motion.div>
                    );
                  })
                )}
                <div ref={chatBottomRef} />
              </div>

              {/* Chat Input panel */}
              <div className="border-t border-gray-100 bg-white p-3.5 space-y-2 flex flex-col">
                <form onSubmit={handleSendMessage} className="flex items-center gap-2 w-full">
                  <input
                    type="text"
                    required
                    placeholder={`写一封回信给 ${activeThreadUser.name}...`}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    className="allow-paste flex-1 bg-gray-50 border border-gray-200 rounded-xl py-2 px-3.5 text-xs text-gray-850 placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                  <button
                    type="submit"
                    disabled={isSending || !text.trim()}
                    className="p-2.5 bg-indigo-600 text-white hover:bg-indigo-550 rounded-xl transition-all shadow-sm active:scale-95 disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {isSending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  </button>
                </form>
                <div className="flex items-center gap-1.5 px-1">
                  <label className="flex items-center gap-1.5 cursor-pointer text-[10px] text-gray-400 select-none hover:text-indigo-600 transition-colors">
                    <input
                      type="checkbox"
                      checked={isSilent}
                      onChange={(e) => setIsSilent(e.target.checked)}
                      className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 h-3 w-3 cursor-pointer"
                    />
                    <span className="flex items-center gap-1">
                      <BellOff className="h-3 w-3 text-gray-400" />
                      发送临时消息（静音无平台通知/弹窗，常用于日常高频闲聊，保护对方免受大量粉丝私信通知轰炸）
                    </span>
                  </label>
                </div>
              </div>
            </>
          ) : (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center text-gray-400">
              <MessageSquare className="h-10 w-10 text-gray-250 mb-3" />
              <h3 className="font-bold text-gray-700 text-sm">选择一个私人会话</h3>
              <p className="text-xs text-gray-400 mt-1 max-w-xs leading-relaxed">
                点击左侧列表里任意用户的会话卡，或通过右上角“发起新私信”来建立一个新的沟通。
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
