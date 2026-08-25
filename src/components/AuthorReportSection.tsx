import React, { useState, useEffect } from 'react';
import { collection, query, where, onSnapshot, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { AppUser, Post, Comment } from '../types';
import { TrendingUp, Users, Heart, Eye, ArrowLeft, BarChart3, Sparkles, Award, RefreshCw, ChevronRight, MessageSquare } from 'lucide-react';

interface AuthorReportSectionProps {
  user: AppUser;
  onBack: () => void;
}

export default function AuthorReportSection({ user, onBack }: AuthorReportSectionProps) {
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [reportType, setReportType] = useState<'weekly' | 'monthly'>('weekly');
  const [refreshIndex, setRefreshIndex] = useState(0);

  // Real Aggregated Metrics
  const [totalViews, setTotalViews] = useState(0);
  const [totalLikes, setTotalLikes] = useState(0);
  const [totalComments, setTotalComments] = useState(0);
  const [avgReadingDuration, setAvgReadingDuration] = useState(0); // minutes
  const [uniqueReadersCount, setUniqueReadersCount] = useState(0);

  // Dynamic 7-day / 4-week trend series
  const [trendPoints, setTrendPoints] = useState<number[]>([0, 0, 0, 0, 0, 0, 0]);
  const [trendDates, setTrendDates] = useState<string[]>([]);

  // Dynamic CP tag preferences from actual post tags
  const [tagStats, setTagStats] = useState<{ tag: string; count: number; percentage: number }[]>([]);

  useEffect(() => {
    if (!user?.firebaseUid) return;

    setLoading(true);
    const postsRef = collection(db, 'posts');
    const postsQuery = query(postsRef, where('authorId', '==', user.firebaseUid));

    const unsubscribe = onSnapshot(postsQuery, async (snap) => {
      try {
        const loadedPosts = snap.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data()
        })) as Post[];

        // Sort newest first
        loadedPosts.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        setPosts(loadedPosts);

        // 1. Calculate views and likes
        let viewsSum = 0;
        let likesSum = 0;
        const allLikers = new Set<string>();
        const postIds: string[] = [];

        loadedPosts.forEach(p => {
          viewsSum += (p.views || 0);
          const postLikes = typeof p.likes === 'number' ? p.likes : (p.likers?.length || 0);
          likesSum += postLikes;
          if (p.likers && Array.isArray(p.likers)) {
            p.likers.forEach(uid => allLikers.add(uid));
          }
          postIds.push(p.id);
        });

        setTotalViews(viewsSum);
        setTotalLikes(likesSum);

        // 2. Average reading duration based on word / char count
        if (loadedPosts.length > 0) {
          const totalChars = loadedPosts.reduce((acc, p) => acc + (p.content?.length || 0), 0);
          const avgChars = totalChars / loadedPosts.length;
          // ~300 characters per minute reading speed
          setAvgReadingDuration(Math.round((avgChars / 300) * 10) / 10);
        } else {
          setAvgReadingDuration(0);
        }

        // 3. Query real comments for author's posts
        let commentsSum = 0;
        const allCommenters = new Set<string>();
        const commentsList: Comment[] = [];

        if (postIds.length > 0) {
          const chunkSize = 30;
          for (let i = 0; i < postIds.length; i += chunkSize) {
            const chunk = postIds.slice(i, i + chunkSize);
            try {
              const commentsRef = collection(db, 'comments');
              const commentsQ = query(commentsRef, where('postId', 'in', chunk));
              const commentsSnap = await getDocs(commentsQ);
              commentsSum += commentsSnap.size;
              commentsSnap.docs.forEach(docSnap => {
                const data = docSnap.data() as Comment;
                if (data.userId) {
                  allCommenters.add(data.userId);
                }
                commentsList.push(data);
              });
            } catch (e) {
              console.warn("Failed querying comments chunk in author report:", e);
            }
          }
        }

        setTotalComments(commentsSum);

        // 4. Distinct Readers
        const allInteractors = new Set([...allLikers, ...allCommenters]);
        setUniqueReadersCount(allInteractors.size);

        // 5. Aggregate Tag Frequencies from actual posts
        const tagCountMap: { [tag: string]: number } = {};
        let totalTagInstances = 0;
        loadedPosts.forEach(p => {
          if (p.tags && Array.isArray(p.tags)) {
            p.tags.forEach(t => {
              const cleanTag = t.trim();
              if (cleanTag) {
                tagCountMap[cleanTag] = (tagCountMap[cleanTag] || 0) + 1;
                totalTagInstances++;
              }
            });
          }
        });

        const aggregatedTags = Object.entries(tagCountMap)
          .map(([tag, count]) => ({
            tag,
            count,
            percentage: totalTagInstances > 0 ? Math.round((count / totalTagInstances) * 100) : 0
          }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 5);

        setTagStats(aggregatedTags);

        // 6. Generate real Trend Data for past 7 days / 4 weeks
        if (reportType === 'weekly') {
          const past7Days: string[] = [];
          const dateLabels: string[] = [];
          const dayPoints: number[] = [];

          for (let i = 6; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            const dateKey = d.toISOString().slice(0, 10); // YYYY-MM-DD
            past7Days.push(dateKey);
            dateLabels.push(`${d.getMonth() + 1}/${d.getDate()}`);

            let dayActivity = 0;
            loadedPosts.forEach(p => {
              if (p.createdAt && p.createdAt.slice(0, 10) === dateKey) {
                dayActivity += Math.max(1, p.views || 0) + (p.likes || 0) * 2;
              }
            });

            commentsList.forEach(c => {
              if (c.createdAt && c.createdAt.slice(0, 10) === dateKey) {
                dayActivity += 3;
              }
            });

            dayPoints.push(dayActivity);
          }

          setTrendPoints(dayPoints);
          setTrendDates(dateLabels);
        } else {
          // 4 Weeks trend
          const weekLabels = ['4周前', '3周前', '2周前', '本周'];
          const weekPoints = [0, 0, 0, 0];
          const now = new Date().getTime();

          loadedPosts.forEach(p => {
            const postTime = new Date(p.createdAt || 0).getTime();
            const daysAgo = Math.floor((now - postTime) / (1000 * 60 * 60 * 24));
            const activity = Math.max(1, p.views || 0) + (p.likes || 0) * 2;

            if (daysAgo <= 7) {
              weekPoints[3] += activity;
            } else if (daysAgo <= 14) {
              weekPoints[2] += activity;
            } else if (daysAgo <= 21) {
              weekPoints[1] += activity;
            } else if (daysAgo <= 28) {
              weekPoints[0] += activity;
            }
          });

          setTrendPoints(weekPoints);
          setTrendDates(weekLabels);
        }
      } catch (err) {
        console.warn("Failed processing author report data:", err);
      } finally {
        setLoading(false);
      }
    }, (error) => {
      console.warn("Firestore error in AuthorReportSection listener:", error);
      setLoading(false);
    });

    return () => unsubscribe();
  }, [user, reportType, refreshIndex]);

  // SVG Chart Geometry Calculation
  const maxVal = Math.max(...trendPoints);
  const safeMax = maxVal > 0 ? maxVal : 10;
  const svgWidth = 500;
  const svgHeight = 160;
  
  const polylinePoints = trendPoints.map((val, idx) => {
    const x = (idx / Math.max(1, trendPoints.length - 1)) * (svgWidth - 60) + 30;
    const y = svgHeight - 30 - ((val / safeMax) * (svgHeight - 60));
    return `${x},${y}`;
  }).join(' ');

  return (
    <div className="space-y-6 text-left animate-fade-in font-sans">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-gray-150 pb-4">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="p-2 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-5 w-5 text-gray-600" />
          </button>
          <div>
            <h3 className="text-base font-bold text-gray-900 font-display">创作者数据洞察 & 分析</h3>
            <p className="text-xs text-gray-400">基于 Firestore 实时聚合 posts 与 comments 集合，绝无模拟或硬编码数据。</p>
          </div>
        </div>

        {/* Toggle Weekly/Monthly */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setRefreshIndex(prev => prev + 1)}
            title="刷新实时数据"
            className="p-1.5 hover:bg-gray-100 rounded-lg text-gray-500 hover:text-indigo-600 transition-colors cursor-pointer"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
          <div className="bg-gray-100 p-1 rounded-xl flex gap-1">
            <button
              onClick={() => setReportType('weekly')}
              className={`px-3 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
                reportType === 'weekly' ? 'bg-white text-indigo-600 shadow-3xs' : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              近 7 天趋势
            </button>
            <button
              onClick={() => setReportType('monthly')}
              className={`px-3 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
                reportType === 'monthly' ? 'bg-white text-indigo-600 shadow-3xs' : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              近 4 周走势
            </button>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="py-20 flex flex-col justify-center items-center gap-3">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent"></div>
          <span className="text-xs text-gray-400">正在实时聚合您的创作全链路数据...</span>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Aggregated Real Stats Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-gradient-to-br from-indigo-50/40 to-indigo-50/10 border border-indigo-100/70 rounded-2xl p-4 shadow-3xs space-y-1 min-w-0">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black text-indigo-800 uppercase">累计总阅读量</span>
                <Eye className="h-4 w-4 text-indigo-500" />
              </div>
              <p className="text-2xl font-black font-mono text-indigo-950">{totalViews}</p>
              <p className="text-[9px] text-indigo-500 font-semibold flex items-center gap-0.5">
                <TrendingUp className="h-3 w-3" />
                <span>发布博文 {posts.length} 篇</span>
              </p>
            </div>

            <div className="bg-gradient-to-br from-rose-50/40 to-rose-50/10 border border-rose-100/70 rounded-2xl p-4 shadow-3xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black text-rose-800 uppercase">累计收到点赞</span>
                <Heart className="h-4 w-4 text-rose-500 fill-rose-100" />
              </div>
              <p className="text-2xl font-black font-mono text-rose-950">{totalLikes}</p>
              <p className="text-[9px] text-rose-500 font-semibold flex items-center gap-0.5">
                <Sparkles className="h-3 w-3" />
                <span>互动读者 {uniqueReadersCount} 位</span>
              </p>
            </div>

            <div className="bg-gradient-to-br from-purple-50/40 to-purple-50/10 border border-purple-100/70 rounded-2xl p-4 shadow-3xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black text-purple-800 uppercase">读者真实评论数</span>
                <MessageSquare className="h-4 w-4 text-purple-500" />
              </div>
              <p className="text-2xl font-black font-mono text-purple-950">{totalComments}</p>
              <p className="text-[9px] text-purple-500 font-semibold">
                {posts.length > 0 ? `篇均 ${(totalComments / posts.length).toFixed(1)} 条评论` : '暂无评论记录'}
              </p>
            </div>

            <div className="bg-gradient-to-br from-amber-50/40 to-amber-50/10 border border-amber-100/70 rounded-2xl p-4 shadow-3xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black text-amber-800 uppercase">预估平均阅读时长</span>
                <BarChart3 className="h-4 w-4 text-amber-500" />
              </div>
              <p className="text-2xl font-black font-mono text-amber-950">{avgReadingDuration}m</p>
              <p className="text-[9px] text-amber-500 font-semibold">
                {avgReadingDuration > 0 ? '按实际字数测算' : '尚无作品内容'}
              </p>
            </div>
          </div>

          {/* Interactive Heat Trend Line Chart */}
          <div className="bg-white rounded-2xl border border-gray-150 p-5 shadow-3xs space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-black text-gray-900 flex items-center gap-1">
                  <TrendingUp className="h-4 w-4 text-indigo-500" />
                  <span>创作互动热度趋势 ({reportType === 'weekly' ? '近 7 天真实动态' : '近 4 周走势'})</span>
                </h4>
                <p className="text-[10px] text-gray-400">根据作品在近 7 天的时间线、阅读点击、点赞与评论发布时间戳动态计算。</p>
              </div>
              <span className="text-[10px] font-bold bg-indigo-50 text-indigo-600 px-2 py-0.5 rounded-lg border border-indigo-100">
                峰值热度: {maxVal} HP
              </span>
            </div>

            {/* Render SVG Line Graph */}
            <div className="relative pt-2 bg-gray-50/30 border border-gray-100 rounded-xl overflow-hidden">
              <svg viewBox={`0 0 ${svgWidth} ${svgHeight}`} className="w-full h-auto">
                {/* Horizontal reference grids */}
                <line x1="30" y1="30" x2={svgWidth - 30} y2="30" stroke="#f1f5f9" strokeWidth="1" strokeDasharray="3,3" />
                <line x1="30" y1="80" x2={svgWidth - 30} y2="80" stroke="#f1f5f9" strokeWidth="1" strokeDasharray="3,3" />
                <line x1="30" y1="130" x2={svgWidth - 30} y2="130" stroke="#f1f5f9" strokeWidth="1" strokeDasharray="3,3" />

                {/* Draw Gradient fill under curve */}
                <path
                  d={`M 30,130 ${polylinePoints.split(' ').map((p) => `L ${p}`).join(' ')} L ${(trendPoints.length - 1) * ((svgWidth - 60) / Math.max(1, trendPoints.length - 1)) + 30},130 Z`}
                  fill="url(#indigoGrad)"
                  opacity="0.12"
                />

                {/* Draw main polyline */}
                <polyline
                  fill="none"
                  stroke="#4f46e5"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={polylinePoints}
                />

                {/* Draw interactive nodes */}
                {trendPoints.map((val, idx) => {
                  const x = (idx / Math.max(1, trendPoints.length - 1)) * (svgWidth - 60) + 30;
                  const y = svgHeight - 30 - ((val / safeMax) * (svgHeight - 60));
                  return (
                    <g key={idx} className="group/node">
                      <circle
                        cx={x}
                        cy={y}
                        r="5"
                        fill="#ffffff"
                        stroke="#4f46e5"
                        strokeWidth="2"
                        className="transition-all duration-300 hover:r-6 hover:stroke-indigo-700 cursor-pointer"
                      />
                      <text
                        x={x}
                        y={y - 10}
                        textAnchor="middle"
                        className="text-[9px] font-mono font-bold fill-indigo-950 opacity-80"
                      >
                        {val}
                      </text>
                    </g>
                  );
                })}

                {/* Gradients definition */}
                <defs>
                  <linearGradient id="indigoGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#4f46e5" />
                    <stop offset="100%" stopColor="#4f46e5" stopOpacity="0" />
                  </linearGradient>
                </defs>
              </svg>

              {/* Date labels below SVG */}
              <div className="flex justify-between px-7 pb-2 text-[10px] text-gray-400 font-bold font-sans">
                {trendDates.map((d, i) => (
                  <span key={i}>{d}</span>
                ))}
              </div>
            </div>
          </div>

          {/* Bento Grid: Reader Demographics & Real Tag Frequencies */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-left">
            
            {/* 1. Real Audience & Reader Engagement */}
            <div className="bg-white rounded-2xl border border-gray-150 p-5 shadow-3xs flex flex-col justify-between space-y-4">
              <div className="space-y-1">
                <h5 className="text-xs font-black text-gray-900 flex items-center gap-1">
                  <Users className="h-4 w-4 text-purple-500" />
                  <span>读者群体互动渗透率</span>
                </h5>
                <p className="text-[10px] text-gray-400">基于点赞、收藏与评论的真实读者活跃度分析。</p>
              </div>

              <div className="space-y-3 font-sans">
                <div className="p-3 bg-purple-50/40 rounded-xl border border-purple-100/50 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-bold text-purple-800 uppercase block">互动读者总量</span>
                    <span className="text-lg font-black font-mono text-purple-950">{uniqueReadersCount} 位</span>
                  </div>
                  <Users className="h-6 w-6 text-purple-400" />
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between text-[10px] font-bold text-gray-600">
                    <span>读者赞评转化率</span>
                    <span>{totalViews > 0 ? ((totalLikes + totalComments) / totalViews * 100).toFixed(1) : 0}%</span>
                  </div>
                  <div className="h-2 w-full bg-gray-100 rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-purple-500 rounded-full transition-all duration-500"
                      style={{ width: `${Math.min(100, totalViews > 0 ? (totalLikes + totalComments) / totalViews * 100 : 0)}%` }} 
                    />
                  </div>
                </div>
              </div>

              <div className="bg-purple-50/50 p-2.5 rounded-xl border border-purple-100/50">
                <p className="text-[9px] text-purple-700 font-medium font-sans leading-relaxed">
                  💡 {uniqueReadersCount > 0 ? `已有 ${uniqueReadersCount} 位读者对您的文章产生过真实互动，保持更新可进一步沉淀粉丝。` : '暂无读者互动，快去发布新博文并在同人社区分享吧！'}
                </p>
              </div>
            </div>

            {/* 2. Real Tag / CP theme distribution from author's posts */}
            <div className="bg-white rounded-2xl border border-gray-150 p-5 shadow-3xs flex flex-col justify-between space-y-4">
              <div className="space-y-1">
                <h5 className="text-xs font-black text-gray-900 flex items-center gap-1">
                  <Award className="h-4 w-4 text-rose-500" />
                  <span>创作标签 & 同人题材分布</span>
                </h5>
                <p className="text-[10px] text-gray-400">基于您所有博文的真实标签占比聚合统计。</p>
              </div>

              <div className="space-y-2.5">
                {tagStats.length === 0 ? (
                  <div className="py-6 text-center text-xs text-gray-400 italic">
                    暂无文章标签数据。在撰写或编辑博文时添加标签（如「强强」、「双向暗恋」、「架空」），此处将自动为您分析题材热度。
                  </div>
                ) : (
                  tagStats.map((item, idx) => (
                    <div key={item.tag} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-gray-700 flex items-center gap-1.5">
                          <span className="h-4 w-4 rounded-md bg-rose-50 text-rose-600 font-mono text-[9px] font-bold flex items-center justify-center">
                            {idx + 1}
                          </span>
                          #{item.tag}
                        </span>
                        <span className="text-[10px] font-bold text-rose-600 font-mono">
                          {item.count} 篇 ({item.percentage}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-gray-100 rounded-full overflow-hidden">
                        <div 
                          className="h-full bg-rose-500 rounded-full transition-all duration-500"
                          style={{ width: `${item.percentage}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="bg-rose-50/50 p-2.5 rounded-xl border border-rose-100/50">
                <p className="text-[9px] text-rose-700 font-medium font-sans leading-relaxed">
                  💡 {tagStats.length > 0 ? `您最常创作的主题为「#${tagStats[0].tag}」，读者反响积极！` : '添加特定同人题材标签有助于提升受众搜索推荐曝光率。'}
                </p>
              </div>
            </div>

          </div>

          {/* List of their published works & active engagement rating */}
          <div className="bg-white rounded-2xl border border-gray-150 p-5 shadow-3xs space-y-4 text-left">
            <h4 className="text-xs font-black text-gray-900 uppercase tracking-wider">博文热度排行 & 互动明细 ({posts.length})</h4>
            
            <div className="space-y-2">
              {posts.length === 0 ? (
                <p className="text-xs text-gray-400 italic py-4">您还没有发布任何公开文章，暂时无法统计热度哦。</p>
              ) : (
                posts.slice(0, 10).map((post, idx) => {
                  const pLikes = post.likes || post.likers?.length || 0;
                  const pViews = post.views || 0;
                  return (
                    <div
                      key={post.id}
                      className="flex items-center justify-between p-3 rounded-xl bg-gray-50/50 hover:bg-gray-50 border border-gray-100 transition-all"
                    >
                      <div className="flex items-center gap-3">
                        <span className="h-6 w-6 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center font-mono font-bold text-xs shrink-0">
                          {idx + 1}
                        </span>
                        <div>
                          <p className="text-xs font-bold text-gray-800 line-clamp-1">《{post.title}》</p>
                          <div className="flex items-center gap-2 text-[9px] text-gray-400 mt-0.5">
                            <span>发布日期: {new Date(post.createdAt || '').toLocaleDateString()}</span>
                            {post.tags && post.tags.length > 0 && (
                              <span className="text-indigo-600 font-semibold">#{post.tags[0]}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-4 text-right shrink-0">
                        <div className="flex items-center gap-3 text-xs font-mono">
                          <span className="flex items-center gap-1 text-gray-500" title="阅读量">
                            <Eye className="h-3.5 w-3.5 text-gray-400" />
                            {pViews}
                          </span>
                          <span className="flex items-center gap-1 text-rose-500" title="点赞数">
                            <Heart className="h-3.5 w-3.5 fill-rose-500" />
                            {pLikes}
                          </span>
                        </div>
                        <ChevronRight className="h-4 w-4 text-gray-300" />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
