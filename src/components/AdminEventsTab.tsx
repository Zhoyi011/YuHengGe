import React, { useState, useEffect } from 'react';
import * as supabaseDb from '../lib/supabaseDb';
import { CampaignEvent } from '../types';
import { Plus, Trash2, Calendar, Award, X, Trophy, Sparkles, Loader2 } from 'lucide-react';
import ConfirmModal from './ConfirmModal';
import { showAppToast } from '../utils/toast';
import { invalidateCampaignEventsCache } from '../utils/dataCache';

export default function AdminEventsTab() {
  const [events, setEvents] = useState<CampaignEvent[]>([]);
  const [loading, setLoading] = useState(true);
  
  // Create Event Form state
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<'writing_challenge' | 'reading_punch' | 'cp_contest'>('writing_challenge');
  const [rules, setRules] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [rewards, setRewards] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [pendingDeleteEventId, setPendingDeleteEventId] = useState<string | null>(null);
  const [deletingEvent, setDeletingEvent] = useState(false);

  // Fetch events (bounded one-time fetch)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    supabaseDb
      .getAllCampaignEvents(50)
      .then((loaded) => {
        if (cancelled) return;
        loaded.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        setEvents(loaded);
      })
      .catch((err) => {
        console.error("Failed to load campaign events:", err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Handle Submit
  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !description.trim() || !rules.trim() || !startDate || !endDate || !rewards.trim()) {
      showAppToast("请填写所有必填字段噢！", "warning");
      return;
    }

    setSubmitting(true);
    try {
      const created = await supabaseDb.createCampaignEvent({
        title: title.trim(),
        description: description.trim(),
        type,
        rules: rules.trim(),
        startDate,
        endDate,
        isActive: true,
        participantCount: 0,
        participants: [],
        rewards: rewards.trim(),
        createdAt: new Date().toISOString()
      });

      setEvents((prev) => [created, ...prev]);
      invalidateCampaignEventsCache();
      showAppToast("站内活动发布成功！🎉 已向全站读者/作者广播！", "success");
      
      // Reset form
      setTitle('');
      setDescription('');
      setRules('');
      setStartDate('');
      setEndDate('');
      setRewards('');
      setShowForm(false);
    } catch (err: any) {
      console.error("Failed to create campaign event:", err);
      showAppToast("发布活动失败: " + err.message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  // Toggle active status
  const handleToggleActive = async (eventId: string, currentStatus: boolean) => {
    try {
      await supabaseDb.updateCampaignEvent(eventId, { isActive: !currentStatus });
      setEvents((prev) =>
        prev.map((evt) => (evt.id === eventId ? { ...evt, isActive: !currentStatus } : evt))
      );
      invalidateCampaignEventsCache();
    } catch (err) {
      console.error("Failed to toggle event status:", err);
    }
  };

  // Delete event
  const handleDeleteEvent = (eventId: string) => {
    setPendingDeleteEventId(eventId);
  };

  const confirmDeleteEvent = async () => {
    if (!pendingDeleteEventId) return;
    setDeletingEvent(true);
    try {
      await supabaseDb.deleteCampaignEvent(pendingDeleteEventId);
      setEvents((prev) => prev.filter((evt) => evt.id !== pendingDeleteEventId));
      invalidateCampaignEventsCache();
      setPendingDeleteEventId(null);
    } catch (err) {
      console.error("Failed to delete event:", err);
    } finally {
      setDeletingEvent(false);
    }
  };

  return (
    <div className="space-y-6 text-left animate-fade-in">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-gray-900 font-display">站内打卡 & 挑战活动管理</h3>
          <p className="text-xs text-gray-400">发起全站创作者或读者的打卡、挑战赛和征文大赛，促进作品产出和读者留存。</p>
        </div>

        {!showForm && (
          <button
            onClick={() => setShowForm(true)}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-sm flex items-center gap-1.5 cursor-pointer hover:scale-102 transition-all self-start sm:self-auto"
          >
            <Plus className="h-4 w-4" />
            <span>发起新站内活动</span>
          </button>
        )}
      </div>

      {/* Creation Form */}
      {showForm && (
        <form onSubmit={handleCreateEvent} className="bg-white rounded-2xl border border-indigo-100 p-6 shadow-sm space-y-4 animate-fade-in">
          <div className="flex items-center justify-between border-b border-gray-150 pb-3">
            <h4 className="text-sm font-bold text-indigo-950 flex items-center gap-1.5 font-display">
              <Sparkles className="h-4 w-4 text-indigo-600 animate-pulse" />
              <span>发起全站特别活动 / 挑战</span>
            </h4>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="p-1 text-gray-400 hover:text-gray-600 rounded-lg"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Left Col */}
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-gray-500 mb-1">活动标题 *</label>
                <input
                  type="text"
                  placeholder="例：7天写作极限更新挑战 / 夏日畅读打卡季"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500 transition-all"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">活动类型 *</label>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value as any)}
                    className="w-full px-2.5 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-xs font-bold text-gray-700 focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500"
                  >
                    <option value="writing_challenge">✍️ 作者连续写作挑战</option>
                    <option value="reading_punch">📖 读者阅读打卡挑战</option>
                    <option value="cp_contest">🔥 同人CP限定征文大赛</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">奖励细则 *</label>
                  <input
                    type="text"
                    placeholder="例：专属「全勤神笔」荣誉勋章"
                    required
                    value={rewards}
                    onChange={(e) => setRewards(e.target.value)}
                    className="w-full px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500/25"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">活动起始日期 *</label>
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500/25"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">活动结束日期 *</label>
                  <input
                    type="date"
                    required
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500/25"
                  />
                </div>
              </div>
            </div>

            {/* Right Col */}
            <div className="space-y-3 flex flex-col justify-between">
              <div>
                <label className="block text-[11px] font-bold text-gray-500 mb-1">活动简介 *</label>
                <textarea
                  placeholder="简述活动的主要内容和意义..."
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={2}
                  className="w-full px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500/25 resize-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-500 mb-1">参与规则 & 标准 *</label>
                <textarea
                  placeholder="列出具体的标准。例：&#10;1. 连续7天每天点击阅读满30分钟。&#10;2. 每天保持发表或更新文章字数不少于1000字。&#10;3. 同人合集作品由读者评选Top10。"
                  required
                  value={rules}
                  onChange={(e) => setRules(e.target.value)}
                  rows={4}
                  className="w-full px-3 py-2 bg-gray-50/50 border border-gray-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500/25 resize-none font-sans"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-gray-100 pt-3">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3 py-1.5 text-xs text-gray-500 hover:text-gray-700 font-bold"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold shadow-sm flex items-center gap-1"
            >
              {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>发布活动</span>
            </button>
          </div>
        </form>
      )}

      {/* Events List */}
      {loading ? (
        <div className="py-12 flex justify-center items-center">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
        </div>
      ) : events.length === 0 ? (
        <div className="text-center py-12 bg-white rounded-2xl border border-gray-150">
          <p className="text-gray-400 text-xs">目前还没有任何发起的站内活动。</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {events.map((evt) => (
            <div
              key={evt.id}
              className="bg-white rounded-2xl border border-gray-150 p-5 shadow-3xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 hover:shadow-xs transition-shadow relative overflow-hidden"
            >
              {/* Type indicator vertical band */}
              <div className={`absolute top-0 bottom-0 left-0 w-1.5 ${
                evt.type === 'writing_challenge' ? 'bg-amber-400' : evt.type === 'reading_punch' ? 'bg-rose-500' : 'bg-indigo-600'
              }`} />

              <div className="space-y-2 flex-grow pl-2 text-left">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase ${
                    evt.type === 'writing_challenge'
                      ? 'bg-amber-50 text-amber-700 border border-amber-100'
                      : evt.type === 'reading_punch'
                      ? 'bg-rose-50 text-rose-700 border border-rose-100'
                      : 'bg-indigo-50 text-indigo-700 border border-indigo-100'
                  }`}>
                    {evt.type === 'writing_challenge' ? '✍️ 写作挑战' : evt.type === 'reading_punch' ? '📖 阅读打卡' : '🔥 CP征文赛'}
                  </span>

                  <h4 className="text-sm font-bold text-gray-900 font-display">
                    {evt.title}
                  </h4>
                  
                  {!evt.isActive && (
                    <span className="px-1.5 py-0.5 rounded-md text-[8px] font-bold bg-gray-100 text-gray-400 border border-gray-200">
                      已下架
                    </span>
                  )}
                </div>

                <p className="text-xs text-gray-500 leading-relaxed font-medium">
                  {evt.description}
                </p>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[10px] text-gray-400 font-semibold">
                  <div className="flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5 text-gray-400" />
                    <span>周期: {evt.startDate} 至 {evt.endDate}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Award className="h-3.5 w-3.5 text-emerald-500" />
                    <span className="text-emerald-700">奖励: {evt.rewards}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Trophy className="h-3.5 w-3.5 text-indigo-500" />
                    <span>已报名参与: {evt.participantCount || 0} 人</span>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2 shrink-0 md:self-center">
                <button
                  onClick={() => handleToggleActive(evt.id, evt.isActive)}
                  className={`px-3 py-1.5 rounded-xl text-[10px] font-black border transition-all cursor-pointer ${
                    evt.isActive
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100/60'
                      : 'bg-gray-50 text-gray-500 border-gray-200 hover:bg-gray-100/80'
                  }`}
                >
                  {evt.isActive ? '● 正在公开展示中' : '○ 已暂时下架隐蔽'}
                </button>
                
                <button
                  onClick={() => handleDeleteEvent(evt.id)}
                  className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors cursor-pointer border border-transparent hover:border-red-100"
                  title="删除活动"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingDeleteEventId)}
        title="下架并删除活动"
        description="确定要下架并永久删除该站内活动吗？此操作无法撤销。"
        confirmText={deletingEvent ? '正在删除...' : '确认删除'}
        variant="danger"
        loading={deletingEvent}
        onConfirm={confirmDeleteEvent}
        onCancel={() => setPendingDeleteEventId(null)}
      />
    </div>
  );
}
