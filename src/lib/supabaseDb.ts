import {
  supabase,
  mapAppUserPatchToRow,
  mapPostToRow,
  mapRowToAnnouncement,
  mapRowToAppUser,
  mapRowToAuthorApplication,
  mapRowToAuthorQuestion,
  mapRowToBooklist,
  mapRowToBookmark,
  mapRowToCampaignEvent,
  mapRowToComment,
  mapRowToCpPoll,
  mapRowToFollow,
  mapRowToHistoryItem,
  mapRowToMessage,
  mapRowToNotification,
  mapRowToPost,
  mapRowToReadingTimeStats,
  mapRowToReport,
  mapRowToSeries,
  mapRowToShortReview,
  mapRowToStoryBounty,
  mapRowToUserStreak,
  mapRowToWritingSubscription,
  mapSeriesToRow,
} from './supabase';
import {
  assertSafePersistedImageUri,
  assertSafeMarkdownImages,
  isPersistedImageUrl,
  sanitizePersistedImageUrl,
} from '../utils/imageUtils';

export const mapNotificationRowFromRealtime = mapRowToNotification;
import {
  Announcement,
  AppUser,
  AuthorApplication,
  AuthorQuestion,
  Booklist,
  Bookmark,
  BountyClaim,
  CampaignEvent,
  Comment,
  CommentReply,
  CPVoteTheme,
  Follow,
  HistoryItem,
  Message,
  Notification,
  Post,
  ReadingTimeStats,
  Report,
  Series,
  ShortReview,
  StoryBounty,
  UserStreak,
  WritingSubscription,
} from '../types';

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

// ============================================================================
// Users
// ============================================================================

export async function getUserById(uid: string): Promise<AppUser | null> {
  if (!uid) return null;
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .eq('id', uid)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRowToAppUser(data) : null;
}

export async function getAllUsers(limitCount = 500): Promise<AppUser[]> {
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToAppUser);
}

export async function getAuthorsDirectory(limitCount = 100): Promise<AppUser[]> {
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .in('role', ['author', 'owner'])
    .limit(limitCount);
  if (error) throw error;
  return (data || [])
    .map(mapRowToAppUser)
    .filter((u) => !u.isDeactivated && u.status !== 'deactivated');
}

export async function getR18AuthorIds(): Promise<string[]> {
  const { data, error } = await supabase
    .from('users')
    .select('id')
    .eq('author_tag', 'r18')
    .limit(500);
  if (error) {
    const code = String((error as any).code || '').toUpperCase();
    const msg = String(error.message || '').toLowerCase();
    if (
      code === '42703' ||
      code === 'PGRST204' ||
      msg.includes('column') ||
      msg.includes('schema cache')
    ) {
      return [];
    }
    throw error;
  }
  return (data || []).map((row: any) => String(row.id || '')).filter(Boolean);
}

export async function getUsersForMessaging(limitCount = 100): Promise<AppUser[]> {
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .limit(limitCount);
  if (error) throw error;
  return (data || [])
    .map(mapRowToAppUser)
    .filter((u) => !u.isDeactivated && u.status !== 'deactivated');
}

export async function getUsersByIds(ids: string[]): Promise<AppUser[]> {
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .in('id', ids);
  if (error) throw error;
  return (data || []).map(mapRowToAppUser);
}

export async function getOwnerUser(): Promise<AppUser | null> {
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .eq('role', 'owner')
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (data) return mapRowToAppUser(data);

  const { data: fallback, error: fbErr } = await supabase
    .from('users')
    .select('*')
    .ilike('email', 'zhoyilee@gmail.com')
    .limit(1)
    .maybeSingle();
  if (fbErr) throw fbErr;
  return fallback ? mapRowToAppUser(fallback) : null;
}

export async function updateUser(uid: string, patch: Partial<AppUser>): Promise<void> {
  if (patch.avatar !== undefined) {
    assertSafePersistedImageUri(patch.avatar, '用户头像');
  }

  const normalizedPatch: Partial<AppUser> = { ...patch };
  if (normalizedPatch.birthday) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(normalizedPatch.birthday).trim());
    if (match) {
      const y = Number(match[1]);
      const m = Number(match[2]);
      const d = Number(match[3]);
      const bd = new Date(y, m - 1, d);
      if (bd.getFullYear() === y && bd.getMonth() === m - 1 && bd.getDate() === d) {
        const now = new Date();
        let age = now.getFullYear() - y;
        const diff = now.getMonth() + 1 - m;
        if (diff < 0 || (diff === 0 && now.getDate() < d)) age -= 1;
        if (age < 18) {
          normalizedPatch.filterR18 = true;
          normalizedPatch.autoBlurR18 = true;
        }
      }
    }
  }

  const payload = mapAppUserPatchToRow(normalizedPatch);
  if (Object.keys(payload).length === 0) return;
  const { error } = await supabase.from('users').update(payload).eq('id', uid);
  if (error) {
    const code = String((error as any).code || '').toUpperCase();
    const msg = String(error.message || '').toLowerCase();
    const isMissingColumn =
      code === '42703' ||
      code === 'PGRST204' ||
      msg.includes('column') ||
      msg.includes('schema cache');

    if (isMissingColumn) {
      if (normalizedPatch.status === 'active') {
        const { error: fallbackErr } = await supabase
          .from('users')
          .update({ status: 'active' })
          .eq('id', uid);
        if (fallbackErr) throw fallbackErr;
      } else if (
        normalizedPatch.bannedUntil !== undefined ||
        normalizedPatch.banReason !== undefined ||
        normalizedPatch.isBanned !== undefined
      ) {
        throw new Error(
          '数据库尚未更新封禁理由与封禁时长字段，请先在 Supabase SQL Editor 运行最新的 supabase/schema.sql 脚本'
        );
      } else {
        // Strip optional newly introduced author-metadata columns if schema migration hasn't run yet
        const optionalKeys = [
          'author_tag',
          'author_note_theme',
          'author_schedule',
          'is_deactivated',
          'deactivated_at',
        ];
        const strippedPayload = { ...payload };
        let removedAny = false;
        for (const k of optionalKeys) {
          if (k in strippedPayload) {
            delete strippedPayload[k];
            removedAny = true;
          }
        }
        if (removedAny) {
          if (Object.keys(strippedPayload).length > 0) {
            const { error: retryErr } = await supabase
              .from('users')
              .update(strippedPayload)
              .eq('id', uid);
            if (retryErr) throw retryErr;
          }
        } else {
          throw error;
        }
      }
    } else {
      throw error;
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('yuhengge:user-updated', { detail: { uid, patch: normalizedPatch } })
    );
  }
}

export async function deactivateCurrentAccount(uid: string): Promise<void> {
  if (!uid) {
    throw new Error('缺少当前账号标识，无法注销');
  }

  const { data, error } = await supabase.rpc('deactivate_my_account');
  if (!error) {
    if (data && typeof data === 'object' && (data as Record<string, any>).success === false) {
      throw new Error('注销失败，请稍后重试');
    }
    return;
  }

  const code = String((error as any).code || '').toUpperCase();
  const msg = String(error.message || '');
  const isMissingRpc =
    code === '42883' ||
    code === 'PGRST202' ||
    msg.toLowerCase().includes('could not find the function') ||
    msg.toLowerCase().includes('does not exist');

  if (!isMissingRpc) {
    throw new Error(msg || '账号注销失败，请稍后重试');
  }

  // Fallback client cleanup if deactivate_my_account RPC is not deployed yet
  const safeDelete = async (table: string, filterFn: (q: any) => any) => {
    try {
      await filterFn(supabase.from(table).delete());
    } catch {
      // Ignore individual cleanup errors on optional/missing rows
    }
  };

  await Promise.all([
    safeDelete('bookmarks', (q) => q.eq('user_id', uid)),
    safeDelete('history', (q) => q.eq('user_id', uid)),
    safeDelete('follows', (q) => q.eq('follower_id', uid)),
    safeDelete('follows', (q) => q.eq('following_id', uid)),
    safeDelete('writing_subscriptions', (q) => q.eq('user_id', uid)),
    safeDelete('writing_subscriptions', (q) => q.eq('author_id', uid)),
    safeDelete('notifications', (q) => q.eq('recipient_id', uid)),
    safeDelete('notifications', (q) => q.eq('sender_id', uid)),
    safeDelete('messages', (q) => q.eq('sender_id', uid)),
    safeDelete('messages', (q) => q.eq('recipient_id', uid)),
    safeDelete('user_streaks', (q) => q.eq('user_id', uid)),
    safeDelete('reading_time_stats', (q) => q.eq('user_id', uid)),
    safeDelete('user_night_owl_counts', (q) => q.eq('user_id', uid)),
    safeDelete('author_applications', (q) => q.eq('user_id', uid)),
    safeDelete('booklists', (q) => q.eq('user_id', uid)),
    safeDelete('cp_voter_logs', (q) => q.eq('user_id', uid)),
    safeDelete('short_reviews', (q) => q.eq('user_id', uid)),
    safeDelete('questions', (q) => q.eq('user_id', uid)),
    safeDelete('comments', (q) => q.eq('user_id', uid)),
    safeDelete('story_bounties', (q) => q.eq('user_id', uid)),
    safeDelete('posts', (q) => q.eq('author_id', uid)),
    safeDelete('series', (q) => q.eq('author_id', uid)),
  ]);

  const scrubPayload: Record<string, unknown> = {
    email: '',
    username: '已注销用户',
    birthday: '',
    avatar: '',
    onboarded: false,
    filter_r18: true,
    auto_blur_r18: true,
    update_plan: '',
    badges: [],
    age_confirmed: false,
    status: 'deactivated',
    is_deactivated: true,
    deactivated_at: new Date().toISOString(),
  };

  const { error: scrubErr } = await supabase.from('users').update(scrubPayload).eq('id', uid);
  if (scrubErr) {
    // Fallback if older schema check constraint lacks 'deactivated'
    const minimalScrub: Record<string, unknown> = {
      email: '',
      username: '已注销用户',
      birthday: '',
      avatar: '',
      onboarded: false,
      filter_r18: true,
      auto_blur_r18: true,
      update_plan: '',
      badges: [],
      age_confirmed: false,
    };
    const { error: minErr } = await supabase.from('users').update(minimalScrub).eq('id', uid);
    if (minErr) throw minErr;
  }
}

export async function deleteUser(uid: string): Promise<void> {
  const { error } = await supabase.from('users').delete().eq('id', uid);
  if (error) throw error;
}

// ============================================================================
// Posts
// ============================================================================

export async function getPublishedPosts(limitCount = 15): Promise<Post[]> {
  const { data, error } = await supabase
    .from('posts')
    .select('*')
    .eq('status', 'published')
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToPost);
}

export async function getAllPostsForAdmin(limitCount = 500): Promise<Post[]> {
  const { data, error } = await supabase
    .from('posts')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToPost);
}

export async function getPostById(postId: string): Promise<Post | null> {
  if (!postId) return null;
  const { data, error } = await supabase
    .from('posts')
    .select('*')
    .eq('id', postId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRowToPost(data) : null;
}

export async function getPostIdByShortId(shortId: string): Promise<string | null> {
  if (!shortId) return null;
  const { data, error } = await supabase
    .from('posts')
    .select('id')
    .eq('short_id', shortId)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.id ? String(data.id) : null;
}

export async function getPostsByAuthor(
  authorId: string,
  onlyPublished = false,
  limitCount = 100
): Promise<Post[]> {
  let req = supabase
    .from('posts')
    .select('*')
    .eq('author_id', authorId)
    .order('created_at', { ascending: false })
    .limit(limitCount);

  if (onlyPublished) {
    req = req.eq('status', 'published');
  }
  const { data, error } = await req;
  if (error) throw error;
  return (data || []).map(mapRowToPost);
}

export async function getPublishedPostsBySeries(seriesId: string, limitCount = 100): Promise<Post[]> {
  const { data, error } = await supabase
    .from('posts')
    .select('*')
    .eq('series_id', seriesId)
    .eq('status', 'published')
    .order('series_order', { ascending: true })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToPost);
}

export async function upsertPost(post: Partial<Post> & { id: string }): Promise<void> {
  assertSafePersistedImageUri(post.coverImage, '文章封面');
  assertSafePersistedImageUri(post.images, '文章配图');
  assertSafePersistedImageUri(post.authorAvatar, '作者头像');
  assertSafeMarkdownImages(post.content, '文章正文');
  const row = mapPostToRow(post);
  const { error } = await supabase.from('posts').upsert(row, { onConflict: 'id' });
  if (error) throw error;
}

export async function updatePost(postId: string, patch: Partial<Post>): Promise<void> {
  assertSafePersistedImageUri(patch.coverImage, '文章封面');
  assertSafePersistedImageUri(patch.images, '文章配图');
  assertSafePersistedImageUri(patch.authorAvatar, '作者头像');
  assertSafeMarkdownImages(patch.content, '文章正文');
  const row = mapPostToRow(patch);
  if (Object.keys(row).length === 0) return;
  const { error } = await supabase.from('posts').update(row).eq('id', postId);
  if (error) throw error;
}

export async function deletePost(postId: string): Promise<void> {
  const { error } = await supabase.from('posts').delete().eq('id', postId);
  if (error) throw error;
}

export async function updatePostsAuthorMeta(
  authorId: string,
  authorName: string,
  authorAvatar?: string
): Promise<void> {
  if (authorAvatar !== undefined) {
    assertSafePersistedImageUri(authorAvatar, '作者头像');
  }
  const patch: Record<string, unknown> = { author_name: authorName };
  if (authorAvatar !== undefined) {
    patch.author_avatar = authorAvatar;
  }
  const { error } = await supabase
    .from('posts')
    .update(patch)
    .eq('author_id', authorId);
  if (error) throw error;
}

export async function incrementPostView(postId: string): Promise<number> {
  const { data, error } = await supabase.rpc('increment_post_view', {
    p_post_id: postId,
  });
  if (error) throw error;
  return Number(data ?? 0);
}

export async function adjustPostCollects(postId: string, delta: number): Promise<number> {
  const { data, error } = await supabase.rpc('adjust_post_collects', {
    p_post_id: postId,
    p_delta: delta,
  });
  if (error) throw error;
  return Number(data ?? 0);
}

export async function togglePostLike(
  postId: string
): Promise<{ liked: boolean; likes: number; likers: string[] }> {
  const { data, error } = await supabase.rpc('toggle_post_like', {
    p_post_id: postId,
  });
  if (error) throw error;
  return {
    liked: Boolean(data?.liked),
    likes: Number(data?.likes ?? 0),
    likers: Array.isArray(data?.likers) ? data.likers : [],
  };
}

export async function countUserLikedPosts(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from('posts')
    .select('id', { count: 'exact', head: true })
    .contains('likers', [userId]);
  if (error) throw error;
  return count ?? 0;
}

// ============================================================================
// Series
// ============================================================================

export async function getSeriesByAuthor(authorId: string, limitCount = 30): Promise<Series[]> {
  const { data, error } = await supabase
    .from('series')
    .select('*')
    .eq('author_id', authorId)
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToSeries);
}

export async function createSeries(series: Series): Promise<Series> {
  assertSafePersistedImageUri(series.coverImage, '系列封面');
  const row = mapSeriesToRow(series);
  const { data, error } = await supabase
    .from('series')
    .insert(row)
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToSeries(data);
}

export async function updateSeries(seriesId: string, patch: Partial<Series>): Promise<void> {
  assertSafePersistedImageUri(patch.coverImage, '系列封面');
  const row = mapSeriesToRow(patch);
  const { error } = await supabase.from('series').update(row).eq('id', seriesId);
  if (error) throw error;
}

export async function deleteSeries(seriesId: string): Promise<void> {
  const { error } = await supabase.from('series').delete().eq('id', seriesId);
  if (error) throw error;
}

export async function updateSeriesAuthorName(authorId: string, authorName: string): Promise<void> {
  const { error } = await supabase
    .from('series')
    .update({ author_name: authorName })
    .eq('author_id', authorId);
  if (error) throw error;
}

// ============================================================================
// Follows & Writing Subscriptions
// ============================================================================

export async function getFollowersOfAuthor(authorId: string, limitCount = 200): Promise<Follow[]> {
  const { data, error } = await supabase
    .from('follows')
    .select('*')
    .eq('following_id', authorId)
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToFollow);
}

export async function getFollowingOfUser(userId: string, limitCount = 200): Promise<Follow[]> {
  const { data, error } = await supabase
    .from('follows')
    .select('*')
    .eq('follower_id', userId)
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToFollow);
}

export async function isFollowingUser(followerId: string, followingId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('follows')
    .select('id')
    .eq('follower_id', followerId)
    .eq('following_id', followingId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function followUser(payload: Omit<Follow, 'id'>): Promise<Follow> {
  const id = `${payload.followerId}_${payload.followingId}`;
  const row = {
    id,
    follower_id: payload.followerId,
    follower_name: payload.followerName,
    follower_avatar: sanitizePersistedImageUrl(payload.followerAvatar),
    following_id: payload.followingId,
    following_name: payload.followingName,
    following_avatar: sanitizePersistedImageUrl(payload.followingAvatar),
    created_at: payload.createdAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('follows')
    .upsert(row, { onConflict: 'id' })
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToFollow(data);
}

export async function unfollowUser(followerId: string, followingId: string): Promise<void> {
  const { error } = await supabase
    .from('follows')
    .delete()
    .eq('follower_id', followerId)
    .eq('following_id', followingId);
  if (error) throw error;
}

export async function getAuthorWritingSubscribers(
  authorId: string,
  limitCount = 200
): Promise<WritingSubscription[]> {
  const { data, error } = await supabase
    .from('writing_subscriptions')
    .select('*')
    .eq('author_id', authorId)
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToWritingSubscription);
}

export async function isSubscribedToAuthor(userId: string, authorId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('writing_subscriptions')
    .select('id')
    .eq('user_id', userId)
    .eq('author_id', authorId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function subscribeToAuthor(payload: Omit<WritingSubscription, 'id'>): Promise<WritingSubscription> {
  const id = `${payload.userId}_${payload.authorId}`;
  const row = {
    id,
    user_id: payload.userId,
    username: payload.username,
    author_id: payload.authorId,
    author_name: payload.authorName,
    created_at: payload.createdAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('writing_subscriptions')
    .upsert(row, { onConflict: 'id' })
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToWritingSubscription(data);
}

export async function unsubscribeFromAuthor(userId: string, authorId: string): Promise<void> {
  const { error } = await supabase
    .from('writing_subscriptions')
    .delete()
    .eq('user_id', userId)
    .eq('author_id', authorId);
  if (error) throw error;
}

// ============================================================================
// Notifications
// ============================================================================

export async function getUserNotifications(recipientId: string, limitCount = 50): Promise<Notification[]> {
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('recipient_id', recipientId)
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToNotification);
}

export async function createNotification(
  payload: Omit<Notification, 'id'> & { id?: string }
): Promise<Notification> {
  const row = {
    id: payload.id || generateId(),
    recipient_id: payload.recipientId,
    sender_id: payload.senderId,
    sender_name: payload.senderName,
    sender_avatar: sanitizePersistedImageUrl(payload.senderAvatar),
    type: payload.type,
    title: payload.title,
    body: payload.body,
    post_id: payload.postId || null,
    post_title: payload.postTitle || null,
    read: Boolean(payload.read),
    created_at: payload.createdAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('notifications')
    .insert(row)
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToNotification(data);
}

export async function createNotificationsBulk(
  payloads: Array<Omit<Notification, 'id'> & { id?: string }>
): Promise<void> {
  if (!payloads.length) return;
  const rows = payloads.map((payload) => ({
    id: payload.id || generateId(),
    recipient_id: payload.recipientId,
    sender_id: payload.senderId,
    sender_name: payload.senderName,
    sender_avatar: sanitizePersistedImageUrl(payload.senderAvatar),
    type: payload.type,
    title: payload.title,
    body: payload.body,
    post_id: payload.postId || null,
    post_title: payload.postTitle || null,
    read: Boolean(payload.read),
    created_at: payload.createdAt || new Date().toISOString(),
  }));
  const { error } = await supabase.from('notifications').insert(rows);
  if (error) throw error;
}

export async function markNotificationRead(notifId: string): Promise<void> {
  const { error } = await supabase
    .from('notifications')
    .update({ read: true })
    .eq('id', notifId);
  if (error) throw error;
}

export async function markNotificationsReadRpc(ids?: string[]): Promise<number> {
  const { data, error } = await supabase.rpc('mark_notifications_read', {
    p_notification_ids: ids && ids.length > 0 ? ids : null,
  });
  if (error) throw error;
  return Number(data ?? 0);
}

export async function deleteNotification(notifId: string): Promise<void> {
  const { error } = await supabase.from('notifications').delete().eq('id', notifId);
  if (error) throw error;
}

// ============================================================================
// Bookmarks & History
// ============================================================================

export async function getUserBookmarks(userId: string, limitCount = 100): Promise<Bookmark[]> {
  const { data, error } = await supabase
    .from('bookmarks')
    .select('*')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToBookmark);
}

export async function countUserBookmarks(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from('bookmarks')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);
  if (error) throw error;
  return count ?? 0;
}

export async function getBookmarkState(
  userId: string,
  postId: string
): Promise<'none' | 'want' | 'reading' | 'read'> {
  const docId = `${userId}_${postId}`;
  const { data, error } = await supabase
    .from('bookmarks')
    .select('state, status')
    .eq('id', docId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return 'none';
  return ((data.state || data.status || 'want') as 'want' | 'reading' | 'read');
}

export async function upsertBookmark(payload: Bookmark): Promise<Bookmark> {
  const st = payload.state || payload.status || 'want';
  const author = payload.authorName || payload.postAuthor || '';
  const cover = sanitizePersistedImageUrl(payload.coverImage || payload.postCover || '');
  const row = {
    id: payload.id || `${payload.userId}_${payload.postId}`,
    user_id: payload.userId,
    post_id: payload.postId,
    post_title: payload.postTitle,
    author_name: author,
    post_author: author,
    cover_image: cover,
    post_cover: cover,
    state: st,
    status: st,
    is_r18: Boolean(payload.isR18),
    progress: Number(payload.progress ?? 0),
    updated_at: payload.updatedAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('bookmarks')
    .upsert(row, { onConflict: 'id' })
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToBookmark(data);
}

export async function deleteBookmark(bookmarkId: string): Promise<void> {
  const { error } = await supabase.from('bookmarks').delete().eq('id', bookmarkId);
  if (error) throw error;
}

export async function getUserHistory(userId: string, limitCount = 100): Promise<HistoryItem[]> {
  const { data, error } = await supabase
    .from('history')
    .select('*')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToHistoryItem);
}

export async function upsertHistory(payload: HistoryItem): Promise<HistoryItem> {
  const row = {
    id: payload.id || `${payload.userId}_${payload.postId}`,
    user_id: payload.userId,
    post_id: payload.postId,
    post_title: payload.postTitle,
    author_name: payload.authorName,
    cover_image: sanitizePersistedImageUrl(payload.coverImage),
    is_r18: Boolean(payload.isR18),
    progress: Number(payload.progress ?? 0),
    updated_at: payload.updatedAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('history')
    .upsert(row, { onConflict: 'id' })
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToHistoryItem(data);
}

export async function deleteHistoryItem(historyId: string): Promise<void> {
  const { error } = await supabase.from('history').delete().eq('id', historyId);
  if (error) throw error;
}

// ============================================================================
// Comments, Short Reviews & Author Questions
// ============================================================================

export async function getPostComments(postId: string, limitCount = 60): Promise<Comment[]> {
  const { data, error } = await supabase
    .from('comments')
    .select('*')
    .eq('post_id', postId)
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToComment);
}

export async function getCommentsForPosts(postIds: string[], limitCount = 300): Promise<Comment[]> {
  if (!postIds.length) return [];
  const { data, error } = await supabase
    .from('comments')
    .select('*')
    .in('post_id', postIds)
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToComment);
}

export async function getRecentComments(limitCount = 200): Promise<Comment[]> {
  const { data, error } = await supabase
    .from('comments')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToComment);
}

export async function createComment(payload: Omit<Comment, 'id'> & { id?: string }): Promise<Comment> {
  const row = {
    id: payload.id || generateId(),
    post_id: payload.postId,
    user_id: payload.userId,
    username: payload.username,
    avatar: sanitizePersistedImageUrl(payload.avatar),
    content: payload.content,
    created_at: payload.createdAt || new Date().toISOString(),
    replies: payload.replies || [],
  };
  const { data, error } = await supabase
    .from('comments')
    .insert(row)
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToComment(data);
}

export async function deleteComment(commentId: string): Promise<void> {
  const { error } = await supabase.from('comments').delete().eq('id', commentId);
  if (error) throw error;
}

export async function appendCommentReply(commentId: string, reply: CommentReply): Promise<CommentReply[]> {
  const { data, error } = await supabase.rpc('append_comment_reply', {
    p_comment_id: commentId,
    p_reply: reply,
  });
  if (error) throw error;
  return Array.isArray(data) ? (data as CommentReply[]) : [];
}

export async function getPostReviews(postId: string, limitCount = 30): Promise<ShortReview[]> {
  const { data, error } = await supabase
    .from('short_reviews')
    .select('*')
    .eq('post_id', postId)
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToShortReview);
}

export async function createShortReview(
  payload: Omit<ShortReview, 'id'> & { id?: string }
): Promise<ShortReview> {
  const row = {
    id: payload.id || generateId(),
    post_id: payload.postId,
    user_id: payload.userId,
    username: payload.username,
    avatar: sanitizePersistedImageUrl(payload.avatar),
    content: payload.content,
    is_featured: Boolean(payload.isFeatured),
    created_at: payload.createdAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('short_reviews')
    .insert(row)
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToShortReview(data);
}

export async function toggleShortReviewFeatured(reviewId: string, isFeatured: boolean): Promise<void> {
  const { error } = await supabase
    .from('short_reviews')
    .update({ is_featured: isFeatured })
    .eq('id', reviewId);
  if (error) throw error;
}

export async function deleteShortReview(reviewId: string): Promise<void> {
  const { error } = await supabase.from('short_reviews').delete().eq('id', reviewId);
  if (error) throw error;
}

export async function getPostQuestions(postId: string, limitCount = 30): Promise<AuthorQuestion[]> {
  const { data, error } = await supabase
    .from('questions')
    .select('*')
    .eq('post_id', postId)
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToAuthorQuestion);
}

export async function createQuestion(
  payload: Omit<AuthorQuestion, 'id'> & { id?: string }
): Promise<AuthorQuestion> {
  const row = {
    id: payload.id || generateId(),
    post_id: payload.postId,
    user_id: payload.userId,
    username: payload.username,
    avatar: sanitizePersistedImageUrl(payload.avatar),
    question: payload.question,
    answer: payload.answer || null,
    answered_at: payload.answeredAt || null,
    created_at: payload.createdAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('questions')
    .insert(row)
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToAuthorQuestion(data);
}

export async function answerQuestion(questionId: string, answer: string): Promise<string> {
  const answeredAt = new Date().toISOString();
  const { error } = await supabase
    .from('questions')
    .update({ answer, answered_at: answeredAt })
    .eq('id', questionId);
  if (error) throw error;
  return answeredAt;
}

export async function deleteQuestion(questionId: string): Promise<void> {
  const { error } = await supabase.from('questions').delete().eq('id', questionId);
  if (error) throw error;
}

// ============================================================================
// Messages
// ============================================================================

export async function getInboxMessages(userId: string, limitCount = 100): Promise<Message[]> {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('recipient_id', userId)
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToMessage);
}

export async function getSentMessages(userId: string, limitCount = 100): Promise<Message[]> {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('sender_id', userId)
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToMessage);
}

export async function sendMessage(
  payload: Omit<Message, 'id' | 'createdAt'> & { id?: string; createdAt?: string }
): Promise<Message> {
  const row = {
    id: payload.id || generateId(),
    sender_id: payload.senderId,
    sender_name: payload.senderName,
    sender_avatar: sanitizePersistedImageUrl(payload.senderAvatar),
    recipient_id: payload.recipientId,
    recipient_name: payload.recipientName,
    recipient_avatar: sanitizePersistedImageUrl(payload.recipientAvatar),
    body: payload.body ?? payload.content ?? '',
    read: Boolean(payload.read ?? false),
    is_silent: Boolean(payload.isSilent ?? false),
    created_at: payload.createdAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('messages')
    .insert(row)
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToMessage(data);
}

export async function markMessagesReadFromSender(senderId: string): Promise<number> {
  const { data, error } = await supabase.rpc('mark_messages_read', {
    p_sender_id: senderId,
  });
  if (error) throw error;
  return Number(data ?? 0);
}

// ============================================================================
// Announcements, Reports & Author Applications
// ============================================================================

export async function getActiveAnnouncements(limitCount = 10): Promise<Announcement[]> {
  const { data, error } = await supabase
    .from('announcements')
    .select('*')
    .eq('active', true)
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToAnnouncement);
}

export async function getAllAnnouncements(limitCount = 50): Promise<Announcement[]> {
  const { data, error } = await supabase
    .from('announcements')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToAnnouncement);
}

export async function createAnnouncement(
  payload: Omit<Announcement, 'id'> & { id?: string }
): Promise<Announcement> {
  const row = {
    id: payload.id || generateId(),
    title: payload.title,
    content: payload.content,
    active: payload.active,
    created_at: payload.createdAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('announcements')
    .insert(row)
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToAnnouncement(data);
}

export async function updateAnnouncement(id: string, patch: Partial<Announcement>): Promise<void> {
  const row: Record<string, unknown> = {};
  if (patch.title !== undefined) row.title = patch.title;
  if (patch.content !== undefined) row.content = patch.content;
  if (patch.active !== undefined) row.active = patch.active;
  const { error } = await supabase.from('announcements').update(row).eq('id', id);
  if (error) throw error;
}

export async function deleteAnnouncement(id: string): Promise<void> {
  const { error } = await supabase.from('announcements').delete().eq('id', id);
  if (error) throw error;
}

export async function getAllReports(limitCount = 200): Promise<Report[]> {
  const { data, error } = await supabase
    .from('reports')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToReport);
}

export async function createReport(payload: Omit<Report, 'id'> & { id?: string }): Promise<Report> {
  const row = {
    id: payload.id || generateId(),
    post_id: payload.postId,
    post_title: payload.postTitle,
    reporter_id: payload.reporterId,
    reporter_name: payload.reporterName,
    reason: payload.reason,
    details: payload.details,
    status: payload.status || 'pending',
    created_at: payload.createdAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('reports')
    .insert(row)
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToReport(data);
}

export async function updateReportStatus(
  reportId: string,
  status: Report['status'],
  adminNote?: string
): Promise<void> {
  const payload: Record<string, unknown> = { status };
  if (adminNote !== undefined) {
    payload.admin_note = adminNote;
  }
  if (status === 'resolved' || status === 'invalid') {
    payload.handled_at = new Date().toISOString();
  }
  const { error } = await supabase
    .from('reports')
    .update(payload)
    .eq('id', reportId);
  if (error) {
    const code = String((error as any).code || '').toUpperCase();
    const msg = String(error.message || '').toLowerCase();
    if (
      code === '42703' ||
      code === 'PGRST204' ||
      msg.includes('column') ||
      msg.includes('schema cache')
    ) {
      const { error: fallbackErr } = await supabase
        .from('reports')
        .update({ status })
        .eq('id', reportId);
      if (fallbackErr) throw fallbackErr;
      return;
    }
    throw error;
  }
}

export interface SubmitUserReportParams {
  targetUserId: string;
  reportCategory: 'normal' | 'secondary_ban_evasion';
  reason: string;
  details: string;
  evidenceUrls: string[];
}

export interface SubmitUserReportResult {
  autoBanned: boolean;
  reportId: string;
  matchedBannedUserId: string | null;
  matchedBannedUsername: string | null;
  bannedUntil: string | null;
  banReason: string | null;
  message: string;
}

export async function submitUserReport(
  params: SubmitUserReportParams
): Promise<SubmitUserReportResult> {
  assertSafePersistedImageUri(params.evidenceUrls, '举报截图证据');
  const cleanUrls = (params.evidenceUrls || [])
    .map((u) => String(u || '').trim())
    .filter((u) => u && isPersistedImageUrl(u));

  if (params.reportCategory === 'secondary_ban_evasion') {
    if (!params.details.trim()) {
      throw new Error('请填写情况说明或原封禁账号线索');
    }
    if (cleanUrls.length === 0) {
      throw new Error('二次举报请至少上传一张截图作为关联证据');
    }
  } else if (!params.reason.trim()) {
    throw new Error('请选择或填写举报原因');
  }

  const { data, error } = await supabase.rpc('submit_user_report', {
    p_target_user_id: params.targetUserId,
    p_report_category: params.reportCategory,
    p_reason: params.reason.trim(),
    p_details: params.details.trim(),
    p_evidence_urls: cleanUrls,
  });

  if (error) {
    const code = String((error as any).code || '').toUpperCase();
    const msg = String(error.message || '');
    if (
      code === '42883' ||
      code === 'PGRST202' ||
      msg.toLowerCase().includes('could not find the function') ||
      msg.toLowerCase().includes('does not exist') ||
      msg.includes('不支持 Base64')
    ) {
      throw new Error(
        '数据库举报函数尚未更新以支持 Base64 截图证据，请在 Supabase SQL Editor 运行最新的 supabase/schema.sql 脚本'
      );
    }
    throw new Error(msg || '提交举报失败，请稍后重试');
  }

  const payload = (data || {}) as Record<string, any>;
  return {
    autoBanned: Boolean(payload.auto_banned),
    reportId: String(payload.report_id || ''),
    matchedBannedUserId: payload.matched_banned_user_id ? String(payload.matched_banned_user_id) : null,
    matchedBannedUsername: payload.matched_banned_username ? String(payload.matched_banned_username) : null,
    bannedUntil: payload.banned_until ? String(payload.banned_until) : null,
    banReason: payload.ban_reason ? String(payload.ban_reason) : null,
    message: String(
      payload.message ||
        (payload.auto_banned
          ? '系统已核实其关联封禁记录并自动处理'
          : '举报已提交至管理后台人工核查')
    ),
  };
}

export async function getUserLatestApplication(userId: string): Promise<AuthorApplication | null> {
  const { data, error } = await supabase
    .from('author_applications')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRowToAuthorApplication(data) : null;
}

export async function getAllAuthorApplications(limitCount = 100): Promise<AuthorApplication[]> {
  const { data, error } = await supabase
    .from('author_applications')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToAuthorApplication);
}

export async function submitAuthorApplication(payload: AuthorApplication): Promise<AuthorApplication> {
  const row = {
    id: payload.id || payload.userId,
    user_id: payload.userId,
    username: payload.username,
    email: payload.email,
    bio: payload.bio,
    sample_content: payload.sampleContent,
    status: payload.status || 'pending',
    reject_reason: payload.rejectReason || null,
    created_at: payload.createdAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('author_applications')
    .upsert(row, { onConflict: 'id' })
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToAuthorApplication(data);
}

export async function updateAuthorApplication(
  appId: string,
  patch: Partial<AuthorApplication>
): Promise<void> {
  const row: Record<string, unknown> = {};
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.rejectReason !== undefined) row.reject_reason = patch.rejectReason;
  const { error } = await supabase
    .from('author_applications')
    .update(row)
    .eq('id', appId);
  if (error) throw error;
}

// ============================================================================
// Community Hub: Bounties, CP Polls, Booklists, Campaign Events
// ============================================================================

export async function getStoryBounties(limitCount = 40): Promise<StoryBounty[]> {
  const { data, error } = await supabase
    .from('story_bounties')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToStoryBounty);
}

export async function createStoryBounty(
  payload: Omit<StoryBounty, 'id'> & { id?: string }
): Promise<StoryBounty> {
  const row = {
    id: payload.id || generateId(),
    user_id: payload.userId,
    username: payload.username,
    avatar: sanitizePersistedImageUrl(payload.avatar),
    title: payload.title,
    description: payload.description,
    reward_amount: Number(payload.rewardAmount || 50),
    status: payload.status || 'open',
    claims: payload.claims || [],
    created_at: payload.createdAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('story_bounties')
    .insert(row)
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToStoryBounty(data);
}

export async function updateStoryBounty(
  bountyId: string,
  patch: { claims?: BountyClaim[]; status?: StoryBounty['status'] }
): Promise<void> {
  const row: Record<string, unknown> = {};
  if (patch.claims !== undefined) row.claims = patch.claims;
  if (patch.status !== undefined) row.status = patch.status;
  const { error } = await supabase
    .from('story_bounties')
    .update(row)
    .eq('id', bountyId);
  if (error) throw error;
}

export async function deleteStoryBounty(bountyId: string): Promise<void> {
  const { error } = await supabase.from('story_bounties').delete().eq('id', bountyId);
  if (error) throw error;
}

export async function getActiveCpPoll(): Promise<CPVoteTheme | null> {
  const { data, error } = await supabase
    .from('cp_polls')
    .select('*')
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRowToCpPoll(data) : null;
}

export async function getAllCpPolls(limitCount = 50): Promise<CPVoteTheme[]> {
  const { data, error } = await supabase
    .from('cp_polls')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToCpPoll);
}

export async function upsertCpPoll(poll: CPVoteTheme): Promise<CPVoteTheme> {
  const row = {
    id: poll.id || generateId(),
    title: poll.title,
    description: poll.description,
    is_active: Boolean(poll.isActive),
    candidates: poll.candidates || [],
    created_at: poll.createdAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('cp_polls')
    .upsert(row, { onConflict: 'id' })
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToCpPoll(data);
}

export async function updateCpPoll(
  pollId: string,
  patch: Partial<CPVoteTheme>
): Promise<void> {
  const row: Record<string, unknown> = {};
  if (patch.title !== undefined) row.title = patch.title;
  if (patch.description !== undefined) row.description = patch.description;
  if (patch.isActive !== undefined) row.is_active = patch.isActive;
  if (patch.candidates !== undefined) row.candidates = patch.candidates;
  const { error } = await supabase
    .from('cp_polls')
    .update(row)
    .eq('id', pollId);
  if (error) throw error;
}

export async function deleteCpPoll(pollId: string): Promise<void> {
  const { error } = await supabase.from('cp_polls').delete().eq('id', pollId);
  if (error) throw error;
}

export async function hasVotedInCpPoll(pollId: string, userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('cp_voter_logs')
    .select('id')
    .eq('poll_id', pollId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function castCpVoteRpc(
  pollId: string,
  candidateId: string,
  username: string
): Promise<CPVoteTheme['candidates']> {
  const { data, error } = await supabase.rpc('cast_cp_vote', {
    p_poll_id: pollId,
    p_candidate_id: candidateId,
    p_username: username,
  });
  if (error) throw error;
  return Array.isArray(data) ? (data as CPVoteTheme['candidates']) : [];
}

export async function getBooklists(
  userId?: string,
  personalOnly = false,
  limitCount = 30
): Promise<Booklist[]> {
  let req = supabase
    .from('booklists')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limitCount);

  if (personalOnly && userId) {
    req = req.eq('user_id', userId);
  }
  const { data, error } = await req;
  if (error) throw error;
  return (data || []).map(mapRowToBooklist);
}

export async function createBooklist(
  payload: Omit<Booklist, 'id'> & { id?: string }
): Promise<Booklist> {
  const row = {
    id: payload.id || generateId(),
    user_id: payload.userId,
    username: payload.username,
    user_avatar: sanitizePersistedImageUrl(payload.userAvatar),
    title: payload.title,
    description: payload.description,
    post_ids: payload.postIds || [],
    posts_info: payload.postsInfo || [],
    likes: Number(payload.likes || 0),
    likers: payload.likers || [],
    created_at: payload.createdAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('booklists')
    .insert(row)
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToBooklist(data);
}

export async function toggleBooklistLikeRpc(
  booklistId: string
): Promise<{ liked: boolean; likes: number; likers: string[] }> {
  const { data, error } = await supabase.rpc('toggle_booklist_like', {
    p_booklist_id: booklistId,
  });
  if (error) throw error;
  return {
    liked: Boolean(data?.liked),
    likes: Number(data?.likes ?? 0),
    likers: Array.isArray(data?.likers) ? data.likers : [],
  };
}

export async function getActiveCampaignEvents(limitCount = 20): Promise<CampaignEvent[]> {
  const { data, error } = await supabase
    .from('campaign_events')
    .select('*')
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToCampaignEvent);
}

export async function getAllCampaignEvents(limitCount = 50): Promise<CampaignEvent[]> {
  const { data, error } = await supabase
    .from('campaign_events')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) throw error;
  return (data || []).map(mapRowToCampaignEvent);
}

export async function createCampaignEvent(
  payload: Omit<CampaignEvent, 'id'> & { id?: string }
): Promise<CampaignEvent> {
  const row = {
    id: payload.id || generateId(),
    title: payload.title,
    description: payload.description,
    type: payload.type,
    rules: payload.rules,
    start_date: payload.startDate,
    end_date: payload.endDate,
    is_active: Boolean(payload.isActive),
    participant_count: Number(payload.participantCount || 0),
    participants: payload.participants || [],
    rewards: payload.rewards,
    created_at: payload.createdAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('campaign_events')
    .insert(row)
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToCampaignEvent(data);
}

export async function updateCampaignEvent(
  eventId: string,
  patch: Partial<CampaignEvent>
): Promise<void> {
  const row: Record<string, unknown> = {};
  if (patch.isActive !== undefined) row.is_active = patch.isActive;
  if (patch.title !== undefined) row.title = patch.title;
  if (patch.description !== undefined) row.description = patch.description;
  const { error } = await supabase
    .from('campaign_events')
    .update(row)
    .eq('id', eventId);
  if (error) throw error;
}

export async function deleteCampaignEvent(eventId: string): Promise<void> {
  const { error } = await supabase.from('campaign_events').delete().eq('id', eventId);
  if (error) throw error;
}

export async function joinCampaignEventRpc(
  eventId: string
): Promise<{ participants: string[]; participantCount: number }> {
  const { data, error } = await supabase.rpc('join_campaign_event', {
    p_event_id: eventId,
  });
  if (error) throw error;
  return {
    participants: Array.isArray(data?.participants) ? data.participants : [],
    participantCount: Number(data?.participantCount ?? 0),
  };
}

// ============================================================================
// Streaks, Reading Time & Night Owl
// ============================================================================

export async function getUserStreak(userId: string): Promise<UserStreak | null> {
  if (!userId) return null;
  const { data, error } = await supabase
    .from('user_streaks')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRowToUserStreak(data) : null;
}

export async function upsertUserStreak(streak: UserStreak): Promise<UserStreak> {
  const row = {
    id: streak.id || streak.userId,
    user_id: streak.userId,
    username: streak.username,
    streak_count: Number(streak.streakCount || 0),
    last_checked_in: streak.lastCheckedIn || '',
    history: streak.history || [],
    badges: streak.badges || [],
    updated_at: streak.updatedAt || new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('user_streaks')
    .upsert(row, { onConflict: 'id' })
    .select('*')
    .single();
  if (error) throw error;
  return mapRowToUserStreak(data);
}

export async function getReadingTimeStats(userId: string): Promise<ReadingTimeStats | null> {
  if (!userId) return null;
  const { data, error } = await supabase
    .from('reading_time_stats')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRowToReadingTimeStats(data) : null;
}

export async function addReadingMinutesRpc(
  minutes: number,
  dateStr: string
): Promise<ReadingTimeStats | null> {
  const { data, error } = await supabase.rpc('add_reading_minutes', {
    p_minutes: minutes,
    p_date_str: dateStr,
  });
  if (error) throw error;
  return data ? mapRowToReadingTimeStats(data as Record<string, unknown>) : null;
}

export async function incrementNightOwlCountRpc(): Promise<number> {
  const { data, error } = await supabase.rpc('increment_night_owl_count');
  if (error) throw error;
  return Number(data ?? 0);
}
