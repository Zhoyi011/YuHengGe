import React, { useState, useEffect } from 'react';
import * as supabaseDb from '../lib/supabaseDb';
import { AppUser, Booklist, Post } from '../types';
import { Plus, Search, BookOpen, Heart, User, Calendar, Check, X, Sparkles, ChevronRight } from 'lucide-react';
import { showAppToast } from '../utils/toast';
import {
  getCachedBooklists,
  getCachedPublishedPostsPool,
  getCachedR18AuthorIds,
  getCachedR18AuthorIdsSync,
  setCachedBooklists,
} from '../utils/dataCache';
import { isR18FilterEnabledForUser } from '../utils/ageCompliance';

interface BooklistsSectionProps {
  user: AppUser | null;
  onSelectPost: (postId: string) => void;
  personalOnly?: boolean; // If true, only show current user's booklists
}

export default function BooklistsSection({ user, onSelectPost, personalOnly = false }: BooklistsSectionProps) {
  const [booklists, setBooklists] = useState<Booklist[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  
  // Creation state
  const [isCreating, setIsCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [selectedPostIds, setSelectedPostIds] = useState<string[]>([]);
  const [availablePosts, setAvailablePosts] = useState<Post[]>([]);
  const [r18AuthorIds, setR18AuthorIds] = useState<string[]>(() => getCachedR18AuthorIdsSync() || []);
  const [postSearch, setPostSearch] = useState('');
  
  // Load booklists from TTL cache (bounded)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getCachedBooklists(user?.uid, personalOnly)
      .then((loaded) => {
        if (!cancelled) {
          setBooklists(loaded);
        }
      })
      .catch((err) => {
        console.warn("Failed to load booklists:", err);
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [user?.uid, personalOnly]);

  // Load available posts for selection from shared cache
  useEffect(() => {
    if (!isCreating) return;
    let cancelled = false;

    Promise.all([
      getCachedPublishedPostsPool(),
      getCachedR18AuthorIds().catch(() => [] as string[]),
    ])
      .then(([posts, ids]) => {
        if (!cancelled) {
          setAvailablePosts(posts);
          setR18AuthorIds(ids);
        }
      })
      .catch((err) => {
        console.warn("Failed to load available posts for booklist creation:", err);
      });

    return () => {
      cancelled = true;
    };
  }, [isCreating]);

  // Toggle post selection
  const togglePostSelection = (postId: string) => {
    setSelectedPostIds(prev =>
      prev.includes(postId) ? prev.filter(id => id !== postId) : [...prev, postId]
    );
  };

  // Handle Booklist Creation
  const handleCreateBooklist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      showAppToast("请先登录再创建书单。", "warning");
      return;
    }
    if (!newTitle.trim()) {
      showAppToast("请输入书单标题。", "warning");
      return;
    }
    if (selectedPostIds.length === 0) {
      showAppToast("书单中至少需要添加一篇文章噢。", "warning");
      return;
    }

    try {
      const postsInfo = selectedPostIds.map(id => {
        const p = availablePosts.find(x => x.id === id);
        return {
          id,
          title: p?.title || '未知文章',
          authorName: p?.authorName || '未知作者'
        };
      });

      const createdBooklist = await supabaseDb.createBooklist({
        userId: user.uid,
        username: user.username,
        userAvatar: user.avatar || '',
        title: newTitle.trim(),
        description: newDesc.trim(),
        postIds: selectedPostIds,
        postsInfo,
        likes: 0,
        likers: [],
        createdAt: new Date().toISOString()
      });

      setBooklists((prev) => {
        const next = [createdBooklist, ...prev];
        setCachedBooklists(next, user.uid, personalOnly);
        return next;
      });
      showAppToast("书单创建成功！已向社区公开分享 ✨", "success");
      
      // Reset
      setNewTitle('');
      setNewDesc('');
      setSelectedPostIds([]);
      setIsCreating(false);
    } catch (err: any) {
      console.error("Failed to create booklist:", err);
      showAppToast("创建书单失败: " + (err?.message || "网络异常或权限配置生效中，请稍后重试"), "error");
    }
  };

  // Like / Unlike booklist via atomic RPC
  const handleLikeBooklist = async (booklistId: string) => {
    if (!user) {
      showAppToast("请登录后再点赞推荐书单。", "warning");
      return;
    }

    try {
      const res = await supabaseDb.toggleBooklistLikeRpc(booklistId);

      setBooklists((prev) => {
        const next = prev.map((b) =>
          b.id === booklistId
            ? {
                ...b,
                likes: res.likes,
                likers: res.likers,
              }
            : b
        );
        setCachedBooklists(next, user.uid, personalOnly);
        return next;
      });
    } catch (err: any) {
      console.error("Failed to like booklist:", err);
      showAppToast("操作失败: " + (err?.message || "网络异常，请重试"), "error");
    }
  };

  // Filtering based on search query
  const filteredBooklists = booklists.filter(b => 
    b.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
    b.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
    b.username.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filterR18Active = isR18FilterEnabledForUser(user);
  const r18AuthorSet = new Set(r18AuthorIds);
  const filteredPosts = availablePosts.filter((p) => {
    if (filterR18Active && (p.isR18 || r18AuthorSet.has(p.authorId))) {
      return false;
    }
    return (
      p.title.toLowerCase().includes(postSearch.toLowerCase()) ||
      p.authorName.toLowerCase().includes(postSearch.toLowerCase())
    );
  });

  return (
    <div className="space-y-6">
      {/* Header and Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-gray-400" />
          <input
            type="text"
            placeholder="搜索书单、标签或创建者..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-white border border-gray-150 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500 transition-all shadow-3xs"
          />
        </div>
        
        {user && !isCreating && (
          <button
            onClick={() => setIsCreating(true)}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-sm flex items-center gap-1.5 cursor-pointer hover:scale-102 transition-all"
          >
            <Plus className="h-4 w-4" />
            <span>分享我的书单</span>
          </button>
        )}
      </div>

      {/* Booklist Creation Form */}
      {isCreating && (
        <form onSubmit={handleCreateBooklist} className="bg-white rounded-2xl border border-indigo-100 p-6 shadow-sm space-y-4 animate-fade-in text-left">
          <div className="flex items-center justify-between border-b border-gray-100 pb-3">
            <h3 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-indigo-600 animate-pulse" />
              <span>创建同人推荐书单</span>
            </h3>
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              className="p-1 text-gray-400 hover:text-gray-600 rounded-lg"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Metadata */}
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-gray-500 mb-1">书单名称 *</label>
                <input
                  type="text"
                  placeholder="例：我最爱的师徒文 TOP10 / 玻璃渣中找糖吃"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500 transition-all"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-500 mb-1">书单推荐语 (选填)</label>
                <textarea
                  placeholder="写下你对这个书单的感言，以及推荐给大家的理由吧..."
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  rows={4}
                  className="w-full px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500 transition-all resize-none"
                />
              </div>
              
              <div className="bg-indigo-50/50 rounded-xl p-3 border border-indigo-100/50 space-y-1">
                <span className="text-[10px] font-bold text-indigo-700 block">💡 提示</span>
                <p className="text-[10px] text-gray-500 leading-relaxed font-sans">
                  优质的书单更容易被其他读者收藏和点赞。你可以选择多篇文章组成合集，点击右侧文章列表即可添加/移除。
                </p>
              </div>
            </div>

            {/* Post Selection */}
            <div className="flex flex-col h-[300px] border border-gray-150 rounded-xl overflow-hidden bg-gray-50/20">
              <div className="p-2.5 bg-white border-b border-gray-150 flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold text-gray-500 uppercase">选择加入书单的文章 ({selectedPostIds.length})</span>
                <div className="relative w-36 sm:w-44">
                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-gray-400" />
                  <input
                    type="text"
                    placeholder="过滤作品或作者..."
                    value={postSearch}
                    onChange={(e) => setPostSearch(e.target.value)}
                    className="w-full pl-8 pr-2 py-1 bg-gray-50 border border-gray-200 rounded-lg text-[10px]"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-2 space-y-1">
                {filteredPosts.length === 0 ? (
                  <div className="py-8 text-center text-[10px] text-gray-400 italic">没有找到符合条件的作品</div>
                ) : (
                  filteredPosts.map(post => {
                    const isSelected = selectedPostIds.includes(post.id);
                    return (
                      <div
                        key={post.id}
                        onClick={() => togglePostSelection(post.id)}
                        className={`flex items-center justify-between p-2 rounded-lg cursor-pointer border transition-all ${
                          isSelected
                            ? 'bg-indigo-50/60 border-indigo-200 text-indigo-900'
                            : 'bg-white border-gray-150 hover:bg-gray-50 text-gray-700'
                        }`}
                      >
                        <div className="flex flex-col text-left">
                          <span className="text-xs font-bold line-clamp-1">{post.title}</span>
                          <span className="text-[9px] text-gray-400 font-medium">作者: {post.authorName}</span>
                        </div>
                        <div className={`h-4 w-4 rounded-full border flex items-center justify-center shrink-0 ${
                          isSelected ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-gray-300'
                        }`}>
                          {isSelected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-gray-100 pt-3">
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              className="px-3 py-1.5 text-xs text-gray-500 hover:text-gray-700 font-bold"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold shadow-sm"
            >
              立即发布书单
            </button>
          </div>
        </form>
      )}

      {/* Booklist Grid */}
      {loading ? (
        <div className="py-12 flex justify-center items-center">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent"></div>
        </div>
      ) : filteredBooklists.length === 0 ? (
        <div className="text-center py-12 bg-white rounded-2xl border border-gray-150">
          <p className="text-gray-400 text-xs">暂无合适书单推荐，快来创建第一个属于你的同人书单吧！✨</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-left">
          {filteredBooklists.map((booklist) => {
            const hasLiked = user && booklist.likers?.includes(user.uid);
            return (
              <div
                key={booklist.id}
                className="bg-white rounded-2xl border border-gray-150 p-5 shadow-3xs flex flex-col justify-between hover:shadow-xs transition-shadow relative overflow-hidden group"
              >
                {/* Visual accent bar */}
                <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-indigo-500/40 via-purple-500/40 to-pink-500/40" />

                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1">
                      <h4 className="font-bold text-gray-900 group-hover:text-indigo-600 transition-colors font-display text-sm leading-snug line-clamp-1">
                        {booklist.title}
                      </h4>
                      <div className="flex items-center gap-1.5 text-[10px] text-gray-400 font-semibold">
                        <User className="h-3 w-3" />
                        <span>{booklist.username}</span>
                        <span>•</span>
                        <Calendar className="h-3 w-3" />
                        <span>{new Date(booklist.createdAt).toLocaleDateString()}</span>
                      </div>
                    </div>
                    
                    <button
                      onClick={() => handleLikeBooklist(booklist.id)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-black border transition-all flex items-center gap-1 shrink-0 ${
                        hasLiked
                          ? 'bg-rose-50 text-rose-600 border-rose-200'
                          : 'bg-white text-gray-500 border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      <Heart className={`h-3.5 w-3.5 ${hasLiked ? 'fill-rose-500 text-rose-500' : ''}`} />
                      <span>{booklist.likes || 0} 推荐</span>
                    </button>
                  </div>

                  {booklist.description && (
                    <p className="text-xs text-gray-500 leading-relaxed font-medium line-clamp-2 bg-gray-50/50 p-2.5 rounded-xl border border-gray-100/60 font-sans">
                      {booklist.description}
                    </p>
                  )}

                  {/* List of post capsules */}
                  <div className="space-y-1.5 pt-1">
                    <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wider block">收录作品 ({booklist.postIds?.length || 0})</span>
                    <div className="space-y-1 max-h-[140px] overflow-y-auto pr-1">
                      {booklist.postsInfo && booklist.postsInfo.map((postInfo) => (
                        <div
                          key={postInfo.id}
                          onClick={() => onSelectPost(postInfo.id)}
                          className="flex items-center justify-between p-2 rounded-xl bg-gray-50/50 hover:bg-indigo-50/30 border border-gray-100/80 cursor-pointer transition-all hover:translate-x-0.5"
                        >
                          <div className="flex items-center gap-2">
                            <BookOpen className="h-3.5 w-3.5 text-indigo-500" />
                            <span className="text-xs font-bold text-gray-700 line-clamp-1">{postInfo.title}</span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0 text-gray-400 text-[9px] font-bold">
                            <span>作者: {postInfo.authorName}</span>
                            <ChevronRight className="h-3 w-3" />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
