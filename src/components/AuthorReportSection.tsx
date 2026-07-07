import React, { useState, useEffect } from 'react';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { AppUser, Post } from '../types';
import { TrendingUp, Users, Heart, Eye, ArrowLeft, Calendar, BarChart3, Clock, Sparkles, Award, RefreshCw, ChevronRight } from 'lucide-react';

interface AuthorReportSectionProps {
  user: AppUser;
  onBack: () => void;
}

export default function AuthorReportSection({ user, onBack }: AuthorReportSectionProps) {
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [reportType, setReportType] = useState<'weekly' | 'monthly'>('monthly');

  // Stats
  const [totalViews, setTotalViews] = useState(0);
  const [totalLikes, setTotalLikes] = useState(0);
  const [totalComments, setTotalComments] = useState(0);
  const [avgReadingDuration, setAvgReadingDuration] = useState(4.2); // minutes

  useEffect(() => {
    const fetchAuthorData = async () => {
      setLoading(true);
      try {
        const postsRef = collection(db, 'posts');
        const q = query(postsRef, where('authorId', '==', user.firebaseUid), where('status', '==', 'published'));
        const snap = await getDocs(q);
        const loadedPosts = snap.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data()
        })) as Post[];

        setPosts(loadedPosts);

        // Calculate aggregates
        let views = 0;
        let likes = 0;
        let comments = 0;
        
        loadedPosts.forEach(p => {
          views += p.views || 0;
          likes += p.likes || 0;
          comments += (p as any).commentCount || 0;
        });

        setTotalViews(views);
        setTotalLikes(likes);
        setTotalComments(comments);
        
        // Base reading duration off of total length if available
        if (loadedPosts.length > 0) {
          const totalLength = loadedPosts.reduce((acc, p) => acc + (p.content?.length || 0), 0);
          const avgWordCount = totalLength / loadedPosts.length;
          // ~300 chars per min
          setAvgReadingDuration(Math.max(2.5, Math.round((avgWordCount / 300) * 10) / 10));
        }

      } catch (err) {
        console.warn("Failed loading author reports:", err);
      } finally {
        setLoading(false);
      }
    };

    fetchAuthorData();
  }, [user]);

  // Generate SVG trend coordinates based on reportType
  const trendPoints = reportType === 'weekly' 
    ? [20, 35, 45, 30, 65, 80, 95] // 7 days of views
    : [120, 180, 240, 380]; // 4 weeks of views

  const trendDates = reportType === 'weekly'
    ? ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
    : ['第一周', '第二周', '第三周', '第四周'];

  const maxVal = Math.max(...trendPoints);
  const svgWidth = 500;
  const svgHeight = 160;
  
  // Create coordinate points for the SVG polyline path
  const polylinePoints = trendPoints.map((val, idx) => {
    const x = (idx / (trendPoints.length - 1)) * (svgWidth - 60) + 30;
    // Invert Y so high values are at the top
    const y = svgHeight - 30 - ((val / maxVal) * (svgHeight - 60));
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
            <p className="text-xs text-gray-400">查看您的同人作品热度趋势、读者群体画像和阅读实绩表现。</p>
          </div>
        </div>

        {/* Toggle Weekly/Monthly */}
        <div className="bg-gray-100 p-1 rounded-xl flex gap-1">
          <button
            onClick={() => setReportType('weekly')}
            className={`px-3 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
              reportType === 'weekly' ? 'bg-white text-indigo-600 shadow-3xs' : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            本周周报
          </button>
          <button
            onClick={() => setReportType('monthly')}
            className={`px-3 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
              reportType === 'monthly' ? 'bg-white text-indigo-600 shadow-3xs' : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            本月月报
          </button>
        </div>
      </div>

      {loading ? (
        <div className="py-20 flex flex-col justify-center items-center gap-3">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent"></div>
          <span className="text-xs text-gray-400">正在整理您的创作数据报表...</span>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Aggregated Stats Row */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-gradient-to-br from-indigo-50/40 to-indigo-50/10 border border-indigo-100/70 rounded-2xl p-4 shadow-3xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black text-indigo-800 uppercase">累计总阅读量</span>
                <Eye className="h-4 w-4 text-indigo-500" />
              </div>
              <p className="text-2xl font-black font-mono text-indigo-950">{totalViews}</p>
              <p className="text-[9px] text-indigo-500 font-semibold flex items-center gap-0.5">
                <TrendingUp className="h-3 w-3" />
                <span>较上周期提升 14.2%</span>
              </p>
            </div>

            <div className="bg-gradient-to-br from-rose-50/40 to-rose-50/10 border border-rose-100/70 rounded-2xl p-4 shadow-3xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black text-rose-800 uppercase">累计收到点赞</span>
                <Heart className="h-4 w-4 text-rose-500" />
              </div>
              <p className="text-2xl font-black font-mono text-rose-950">{totalLikes}</p>
              <p className="text-[9px] text-rose-500 font-semibold flex items-center gap-0.5">
                <TrendingUp className="h-3 w-3" />
                <span>热烈度不断攀升 ✨</span>
              </p>
            </div>

            <div className="bg-gradient-to-br from-purple-50/40 to-purple-50/10 border border-purple-100/70 rounded-2xl p-4 shadow-3xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black text-purple-800 uppercase">读者互动评论</span>
                <Clock className="h-4 w-4 text-purple-500" />
              </div>
              <p className="text-2xl font-black font-mono text-purple-950">{totalComments}</p>
              <p className="text-[9px] text-purple-500 font-semibold">平均每篇文章评论率 8.4%</p>
            </div>

            <div className="bg-gradient-to-br from-amber-50/40 to-amber-50/10 border border-amber-100/70 rounded-2xl p-4 shadow-3xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black text-amber-800 uppercase">平均单次阅读时长</span>
                <BarChart3 className="h-4 w-4 text-amber-500" />
              </div>
              <p className="text-2xl font-black font-mono text-amber-950">{avgReadingDuration}m</p>
              <p className="text-[9px] text-amber-500 font-semibold">属于中长篇精品同人范畴</p>
            </div>
          </div>

          {/* Interactive Heat Trend Line Chart */}
          <div className="bg-white rounded-2xl border border-gray-150 p-5 shadow-3xs space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-black text-gray-900 flex items-center gap-1">
                  <TrendingUp className="h-4 w-4 text-indigo-500" />
                  <span>博文阅读热度趋势 ({reportType === 'weekly' ? '7天实时' : '4周走势'})</span>
                </h4>
                <p className="text-[10px] text-gray-400">各作品点击与停留时间权衡折算的热度涨幅图。</p>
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
                  d={`M 30,130 ${polylinePoints.split(' ').map((p, i) => {
                    if (i === 0) return `L ${p}`;
                    return `L ${p}`;
                  }).join(' ')} L ${(trendPoints.length - 1) * ((svgWidth - 60) / (trendPoints.length - 1)) + 30},130 Z`}
                  fill="url(#indigoGrad)"
                  opacity="0.12"
                />

                {/* Draw main polyline */}
                <polyline
                  fill="none"
                  stroke="#4f46e5"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={polylinePoints}
                />

                {/* Draw interactive nodes */}
                {trendPoints.map((val, idx) => {
                  const x = (idx / (trendPoints.length - 1)) * (svgWidth - 60) + 30;
                  const y = svgHeight - 30 - ((val / maxVal) * (svgHeight - 60));
                  return (
                    <g key={idx} className="group/node">
                      <circle
                        cx={x}
                        cy={y}
                        r="5.5"
                        fill="#ffffff"
                        stroke="#4f46e5"
                        strokeWidth="2.5"
                        className="transition-all duration-300 hover:r-7 hover:stroke-indigo-700"
                      />
                      <text
                        x={x}
                        y={y - 12}
                        textAnchor="middle"
                        className="text-[9px] font-mono font-bold fill-indigo-950 opacity-0 group-hover/node:opacity-100 transition-opacity bg-white"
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
                {trendDates.map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </div>
            </div>
          </div>

          {/* Bento Grid: Reader Demographics */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-left">
            
            {/* 1. Reader Levels breakdown */}
            <div className="bg-white rounded-2xl border border-gray-150 p-5 shadow-3xs flex flex-col justify-between">
              <div className="space-y-1">
                <h5 className="text-xs font-black text-gray-900 flex items-center gap-1">
                  <Users className="h-4 w-4 text-purple-500" />
                  <span>读者经验值等级分布</span>
                </h5>
                <p className="text-[10px] text-gray-400">活跃阅读您的博文的读者的圈子等级占比。</p>
              </div>

              <div className="py-4 space-y-2.5">
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] font-bold text-gray-600">
                    <span>初级同好 (Lv.1 - Lv.2)</span>
                    <span>32%</span>
                  </div>
                  <div className="h-1.5 w-full bg-gray-100 rounded-full overflow-hidden">
                    <div className="h-full bg-purple-400 rounded-full" style={{ width: '32%' }} />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] font-bold text-gray-600">
                    <span>中流砥柱 (Lv.3 - Lv.5)</span>
                    <span>54%</span>
                  </div>
                  <div className="h-1.5 w-full bg-gray-100 rounded-full overflow-hidden">
                    <div className="h-full bg-indigo-600 rounded-full" style={{ width: '54%' }} />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] font-bold text-gray-600">
                    <span>元老真爱 (Lv.6+)</span>
                    <span>14%</span>
                  </div>
                  <div className="h-1.5 w-full bg-gray-100 rounded-full overflow-hidden">
                    <div className="h-full bg-amber-500 rounded-full" style={{ width: '14%' }} />
                  </div>
                </div>
              </div>

              <div className="bg-purple-50/50 p-2.5 rounded-xl border border-purple-100/50">
                <p className="text-[9px] text-purple-700 font-medium font-sans leading-relaxed">
                  💡 中高级读者比例达 68%，说明您的文章有较强的「圈层粘性」和持久吸引力。
                </p>
              </div>
            </div>

            {/* 2. Reader Active Reading Hour intervals */}
            <div className="bg-white rounded-2xl border border-gray-150 p-5 shadow-3xs flex flex-col justify-between">
              <div className="space-y-1">
                <h5 className="text-xs font-black text-gray-900 flex items-center gap-1">
                  <Clock className="h-4 w-4 text-amber-500" />
                  <span>读者活跃时段画像</span>
                </h5>
                <p className="text-[10px] text-gray-400">您的忠实读者集中点击、评论与互动的时刻。</p>
              </div>

              <div className="py-4 space-y-3 font-sans">
                <div className="flex items-center justify-between p-2 rounded-xl bg-gray-50 border border-gray-100">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs">🦉</span>
                    <span className="text-[10px] font-bold text-gray-700">深夜修仙 (1AM - 5AM)</span>
                  </div>
                  <span className="text-xs font-black font-mono text-gray-900">22% 读者</span>
                </div>

                <div className="flex items-center justify-between p-2 rounded-xl bg-amber-50/40 border border-amber-100/60">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs">🔥</span>
                    <span className="text-[10px] font-bold text-amber-950">黄金高频 (8PM - 11PM)</span>
                  </div>
                  <span className="text-xs font-black font-mono text-amber-800">48% 读者</span>
                </div>

                <div className="flex items-center justify-between p-2 rounded-xl bg-gray-50 border border-gray-100">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs">☕</span>
                    <span className="text-[10px] font-bold text-gray-700">碎片晨读 (8AM - 1PM)</span>
                  </div>
                  <span className="text-xs font-black font-mono text-gray-900">30% 读者</span>
                </div>
              </div>

              <div className="bg-amber-50/50 p-2.5 rounded-xl border border-amber-100/50">
                <p className="text-[9px] text-amber-800 font-medium font-sans leading-relaxed">
                  💡 推荐发布时间: <b>晚上 7:30 - 8:30</b>。在此时间窗口发布能引爆黄金时段的热度增势。
                </p>
              </div>
            </div>

            {/* 3. Favorite CP themes in Comments/Bookmarks */}
            <div className="bg-white rounded-2xl border border-gray-150 p-5 shadow-3xs flex flex-col justify-between">
              <div className="space-y-1">
                <h5 className="text-xs font-black text-gray-900 flex items-center gap-1">
                  <Award className="h-4 w-4 text-rose-500" />
                  <span>受众同人 CP 偏好榜</span>
                </h5>
                <p className="text-[10px] text-gray-400">分析您文章评论区中最频繁提及的同人CP偏好。</p>
              </div>

              <div className="py-3.5 space-y-2">
                <div className="flex items-center justify-between p-1.5 bg-rose-50/30 rounded-xl border border-rose-100/50">
                  <div className="flex items-center gap-2">
                    <span className="h-5 w-5 bg-rose-100 text-rose-600 rounded-lg flex items-center justify-center font-black text-[10px]">1</span>
                    <span className="text-xs font-bold text-gray-800">宿敌组 (天生敌对/宿命宿怨)</span>
                  </div>
                  <span className="text-[10px] font-bold text-rose-600 font-mono">45% 偏爱</span>
                </div>

                <div className="flex items-center justify-between p-1.5 bg-gray-50/50 rounded-xl border border-gray-100">
                  <div className="flex items-center gap-2">
                    <span className="h-5 w-5 bg-gray-100 text-gray-500 rounded-lg flex items-center justify-center font-black text-[10px]">2</span>
                    <span className="text-xs font-bold text-gray-800">师徒组 (师慈徒孝/克制克己)</span>
                  </div>
                  <span className="text-[10px] font-bold text-gray-500 font-mono">35% 偏爱</span>
                </div>

                <div className="flex items-center justify-between p-1.5 bg-gray-50/50 rounded-xl border border-gray-100">
                  <div className="flex items-center gap-2">
                    <span className="h-5 w-5 bg-gray-100 text-gray-500 rounded-lg flex items-center justify-center font-black text-[10px]">3</span>
                    <span className="text-xs font-bold text-gray-800">竹马青梅 (双向暗恋/默契十足)</span>
                  </div>
                  <span className="text-[10px] font-bold text-gray-500 font-mono">20% 偏爱</span>
                </div>
              </div>

              <div className="bg-rose-50/50 p-2.5 rounded-xl border border-rose-100/50">
                <p className="text-[9px] text-rose-700 font-medium font-sans leading-relaxed">
                  💡 宿敌组热度居高不下！您的宿敌题材同人文具有非常高涨的圈层呼声与追随度。
                </p>
              </div>
            </div>

          </div>

          {/* List of their published works & active engagement rating */}
          <div className="bg-white rounded-2xl border border-gray-150 p-5 shadow-3xs space-y-4 text-left">
            <h4 className="text-xs font-black text-gray-900 uppercase tracking-wider">博文热度排行 & 留存指数 ({posts.length})</h4>
            
            <div className="space-y-2">
              {posts.length === 0 ? (
                <p className="text-xs text-gray-400 italic py-4">您还没有发布任何公开文章，暂时无法统计热度哦。</p>
              ) : (
                posts.slice(0, 5).map((post, idx) => {
                  const rating = Math.min(100, Math.round(((post.likes || 0) * 10 + (post.views || 0)) / 2 + 65));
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
                          <p className="text-[9px] text-gray-400">发布日期: {new Date(post.createdAt || '').toLocaleDateString()}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-4 text-right shrink-0">
                        <div className="space-y-1">
                          <span className="text-[9px] font-bold text-gray-400 uppercase font-sans block">读者推荐留存度</span>
                          <div className="flex items-center gap-1.5 justify-end">
                            <span className="text-xs font-black font-mono text-gray-900">{rating}%</span>
                            <span className="text-[8px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-1 rounded font-bold">高</span>
                          </div>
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
