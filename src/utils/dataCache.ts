import {
  Announcement,
  AppUser,
  AuthorApplication,
  AuthorQuestion,
  Booklist,
  Bookmark,
  CampaignEvent,
  Comment,
  CPVoteTheme,
  Follow,
  HistoryItem,
  Post,
  Series,
  ShortReview,
  StoryBounty,
  UserStreak,
} from '../types';
import { isSupabaseTransientOrRateLimitError } from '../lib/supabase';
import * as supabaseDb from '../lib/supabaseDb';
import { safeLocalStorage, safeSessionStorage } from './safeStorage';
import { showAppToast } from './toast';

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

export type CachedBookmarkItem = Bookmark & {
  isR18?: boolean;
  status?: 'want' | 'reading' | 'read';
  postCover?: string;
  postAuthor?: string;
};

export type CachedHistoryItem = HistoryItem & {
  isR18?: boolean;
};

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const SHORT_TTL_MS = 3 * 60 * 1000;
const LONG_TTL_MS = 30 * 60 * 1000;
const RATE_LIMIT_PAUSE_DURATION_MS = 2 * 60 * 1000;
const RATE_LIMIT_PAUSE_STORAGE_KEY = 'supabase_sync_paused_until';

const inFlightRequests = new Map<string, Promise<any>>();
const memoryCache = new Map<string, CacheEntry<any>>();
const postsByIdMap = new Map<string, Post>();
const postsByIdTimestamps = new Map<string, number>();
let publishedPoolCachedAt = 0;
let publishedPoolIsComplete = false;
let homePostsCacheVersion = 0;
let rateLimitPausedUntil = 0;
let rateLimitToastShownAt = 0;

export function getHomePostsCacheVersion(): number {
  return homePostsCacheVersion;
}

const userProfileCache = new Map<string, { username: string; avatar: string; expiresAt: number }>();

function getLocalDateKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isQuotaPaused(): boolean {
  const now = Date.now();
  if (rateLimitPausedUntil > now) return true;
  try {
    const raw = safeLocalStorage.getItem(RATE_LIMIT_PAUSE_STORAGE_KEY);
    if (!raw) return false;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > now) {
      rateLimitPausedUntil = parsed;
      return true;
    }
    if (Number.isFinite(parsed) && parsed <= now) {
      safeLocalStorage.removeItem(RATE_LIMIT_PAUSE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
  return false;
}

export function markQuotaPaused(notify = true): void {
  const now = Date.now();
  rateLimitPausedUntil = now + RATE_LIMIT_PAUSE_DURATION_MS;
  try {
    safeLocalStorage.setItem(RATE_LIMIT_PAUSE_STORAGE_KEY, String(rateLimitPausedUntil));
  } catch {
    // Ignore storage errors
  }
  if (notify && now - rateLimitToastShownAt > 60 * 1000) {
    rateLimitToastShownAt = now;
    showAppToast('云端网络或速率受限，已自动暂缓后台非关键同步以保障核心阅读体验。', 'warning');
  }
}

export function isRateLimitOrTransientError(err: unknown): boolean {
  return isSupabaseTransientOrRateLimitError(err);
}

function dedupeInFlight<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key);
  if (existing) {
    return existing as Promise<T>;
  }
  const promise = fetcher().finally(() => {
    inFlightRequests.delete(key);
  });
  inFlightRequests.set(key, promise);
  return promise;
}

function patchPostInListCaches(post: Post): void {
  const now = Date.now();
  for (const [key, entry] of memoryCache.entries()) {
    if (!entry || entry.expiresAt <= now || !Array.isArray(entry.data)) continue;
    if (
      key.startsWith('home_posts_') ||
      key.startsWith('author_posts_') ||
      key.startsWith('author_all_posts_') ||
      key.startsWith('series_chapters_')
    ) {
      const list = entry.data as Post[];
      const idx = list.findIndex((p) => p && p.id === post.id);
      if (idx >= 0) {
        const next = [...list];
        next[idx] = post;
        memoryCache.set(key, { ...entry, data: next });
      }
    }
  }
}

function removePostFromListCaches(postId: string): void {
  for (const [key, entry] of memoryCache.entries()) {
    if (!entry || !Array.isArray(entry.data)) continue;
    if (
      key.startsWith('home_posts_') ||
      key.startsWith('author_posts_') ||
      key.startsWith('author_all_posts_') ||
      key.startsWith('series_chapters_')
    ) {
      const list = entry.data as Post[];
      if (list.some((p) => p && p.id === postId)) {
        memoryCache.set(key, { ...entry, data: list.filter((p) => p.id !== postId) });
      }
    }
  }
}

export function seedPostsCache(posts: Post[]): void {
  const now = Date.now();
  for (const p of posts) {
    if (p && p.id) {
      postsByIdMap.set(p.id, p);
      postsByIdTimestamps.set(p.id, now);
    }
  }
  if (posts.length > 0 && publishedPoolCachedAt === 0) {
    publishedPoolCachedAt = now;
  }
}

export function upsertCachedPost(post: Post): void {
  if (!post || !post.id) return;
  postsByIdMap.set(post.id, post);
  postsByIdTimestamps.set(post.id, Date.now());
  patchPostInListCaches(post);
  homePostsCacheVersion += 1;
}

export function removeCachedPost(postId: string): void {
  if (!postId) return;
  postsByIdMap.delete(postId);
  postsByIdTimestamps.delete(postId);
  removePostFromListCaches(postId);
  publishedPoolIsComplete = false;
  publishedPoolCachedAt = 0;
  homePostsCacheVersion += 1;
}

export function getCachedPostById(postId: string): Post | null {
  return postsByIdMap.get(postId) || null;
}

export async function getCachedPostByIdFresh(
  postId: string,
  ttlMs = SHORT_TTL_MS,
  forceRefresh = false
): Promise<Post | null> {
  if (!postId) return null;
  const cached = postsByIdMap.get(postId);
  const cachedAt = postsByIdTimestamps.get(postId) || 0;
  if (!forceRefresh && cached && Date.now() - cachedAt < ttlMs) {
    return cached;
  }

  return dedupeInFlight(`post_doc_${postId}`, async () => {
    const loaded = await supabaseDb.getPostById(postId);
    if (!loaded) {
      removeCachedPost(postId);
      return null;
    }
    upsertCachedPost(loaded);
    return loaded;
  });
}

export function invalidateHomePostsCache(): void {
  for (const key of Array.from(memoryCache.keys())) {
    if (key.startsWith('home_posts_')) {
      memoryCache.delete(key);
    }
  }
  publishedPoolIsComplete = false;
  publishedPoolCachedAt = 0;
  homePostsCacheVersion += 1;
}

export function invalidatePostCache(postId?: string): void {
  if (postId) {
    postsByIdTimestamps.delete(postId);
  }
  invalidateHomePostsCache();
  for (const key of Array.from(memoryCache.keys())) {
    if (
      key.startsWith('author_posts_') ||
      key.startsWith('author_all_posts_') ||
      key.startsWith('series_chapters_')
    ) {
      memoryCache.delete(key);
    }
  }
}

export async function getCachedHomePosts(
  feedLimit = 15,
  forceRefresh = false
): Promise<{ posts: Post[]; usedFallback: boolean }> {
  const cacheKey = `home_posts_${feedLimit}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as { posts: Post[]; usedFallback: boolean };
  }

  return dedupeInFlight(cacheKey, async () => {
    const loaded = await supabaseDb.getPublishedPosts(feedLimit);
    seedPostsCache(loaded);
    const result = { posts: loaded, usedFallback: false };
    memoryCache.set(cacheKey, { data: result, expiresAt: Date.now() + SHORT_TTL_MS });
    return result;
  });
}

export async function getCachedPublishedPostsPool(forceRefresh = false): Promise<Post[]> {
  const now = Date.now();
  if (
    !forceRefresh &&
    publishedPoolIsComplete &&
    now - publishedPoolCachedAt < DEFAULT_TTL_MS &&
    postsByIdMap.size > 0
  ) {
    return Array.from(postsByIdMap.values()).filter((p) => p.status === 'published');
  }

  return dedupeInFlight('published_posts_pool', async () => {
    const loaded = await supabaseDb.getPublishedPosts(40);
    seedPostsCache(loaded);
    publishedPoolCachedAt = Date.now();
    publishedPoolIsComplete = true;
    return loaded;
  });
}

export async function getCachedAuthorPosts(authorId: string, forceRefresh = false): Promise<Post[]> {
  if (!authorId) return [];
  const cacheKey = `author_posts_${authorId}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as Post[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const loaded = await supabaseDb.getPostsByAuthor(authorId, true, 60);
    seedPostsCache(loaded);
    memoryCache.set(cacheKey, { data: loaded, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return loaded;
  });
}

export async function getCachedAuthorAllPosts(authorId: string, forceRefresh = false): Promise<Post[]> {
  if (!authorId) return [];
  const cacheKey = `author_all_posts_${authorId}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as Post[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const loaded = await supabaseDb.getPostsByAuthor(authorId, false, 100);
    seedPostsCache(loaded.filter((p) => p.status === 'published'));
    memoryCache.set(cacheKey, { data: loaded, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return loaded;
  });
}

export function setCachedAuthorAllPosts(authorId: string, posts: Post[]): void {
  if (!authorId) return;
  memoryCache.set(`author_all_posts_${authorId}`, {
    data: posts,
    expiresAt: Date.now() + DEFAULT_TTL_MS,
  });
}

export async function getCachedAuthorSeries(authorId: string, forceRefresh = false): Promise<Series[]> {
  if (!authorId) return [];
  const cacheKey = `author_series_${authorId}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as Series[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const loaded = await supabaseDb.getSeriesByAuthor(authorId, 30);
    memoryCache.set(cacheKey, { data: loaded, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return loaded;
  });
}

export function setCachedAuthorSeries(authorId: string, seriesList: Series[]): void {
  if (!authorId) return;
  memoryCache.set(`author_series_${authorId}`, {
    data: seriesList,
    expiresAt: Date.now() + DEFAULT_TTL_MS,
  });
}

export function invalidateAuthorsDirectoryCache(): void {
  memoryCache.delete('authors_directory');
  memoryCache.delete('r18_author_ids');
}

export function invalidateAuthorDataCache(authorId: string): void {
  if (!authorId) return;
  memoryCache.delete(`author_posts_${authorId}`);
  memoryCache.delete(`author_all_posts_${authorId}`);
  memoryCache.delete(`author_series_${authorId}`);
  memoryCache.delete(`author_profile_${authorId}`);
  userProfileCache.delete(authorId);
  invalidateAuthorsDirectoryCache();
}

if (typeof window !== 'undefined') {
  window.addEventListener('yuhengge:user-updated', (event: Event) => {
    const customEvent = event as CustomEvent<{ uid?: string; patch?: Partial<AppUser> }>;
    const updatedUid = customEvent?.detail?.uid;
    if (updatedUid) {
      memoryCache.delete(`author_profile_${updatedUid}`);
      userProfileCache.delete(updatedUid);
    }
    invalidateAuthorsDirectoryCache();
  });
}

export async function getCachedSeriesChapters(seriesId: string, forceRefresh = false): Promise<Post[]> {
  if (!seriesId) return [];
  const cacheKey = `series_chapters_${seriesId}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as Post[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const loaded = await supabaseDb.getPublishedPostsBySeries(seriesId, 100);
    loaded.sort((a, b) => (a.seriesOrder || 0) - (b.seriesOrder || 0));
    seedPostsCache(loaded);
    memoryCache.set(cacheKey, { data: loaded, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return loaded;
  });
}

export async function getCachedAuthorProfile(authorId: string, forceRefresh = false): Promise<AppUser | null> {
  if (!authorId) return null;
  const cacheKey = `author_profile_${authorId}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as AppUser | null;
  }

  return dedupeInFlight(cacheKey, async () => {
    const userObj = await supabaseDb.getUserById(authorId);
    if (userObj) {
      userProfileCache.set(authorId, {
        username: userObj.username || '',
        avatar: userObj.avatar || '',
        expiresAt: Date.now() + DEFAULT_TTL_MS,
      });
    }
    memoryCache.set(cacheKey, { data: userObj, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return userObj;
  });
}

export async function getCachedAuthorsDirectory(forceRefresh = false): Promise<AppUser[]> {
  const cacheKey = 'authors_directory';
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as AppUser[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const usersList = await supabaseDb.getAuthorsDirectory(100);
    for (const u of usersList) {
      userProfileCache.set(u.uid, {
        username: u.username || '',
        avatar: u.avatar || '',
        expiresAt: Date.now() + DEFAULT_TTL_MS,
      });
    }

    usersList.sort((a, b) => {
      if (a.role === 'owner') return -1;
      if (b.role === 'owner') return 1;
      const levelWeight: Record<string, number> = { vip: 3, signed: 2, normal: 1 };
      return (levelWeight[b.level || 'normal'] || 0) - (levelWeight[a.level || 'normal'] || 0);
    });

    memoryCache.set(cacheKey, { data: usersList, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return usersList;
  });
}

export function getCachedR18AuthorIdsSync(): string[] | null {
  const now = Date.now();
  const cachedIds = memoryCache.get('r18_author_ids');
  if (cachedIds && cachedIds.expiresAt > now) {
    return cachedIds.data as string[];
  }
  return null;
}

export async function getCachedR18AuthorIds(forceRefresh = false): Promise<string[]> {
  const cacheKey = 'r18_author_ids';
  const now = Date.now();
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > now) {
    return cached.data as string[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const ids = new Set<string>(await supabaseDb.getR18AuthorIds());
    const dirCached = memoryCache.get('authors_directory');
    if (dirCached && dirCached.expiresAt > Date.now()) {
      for (const u of dirCached.data as AppUser[]) {
        if (u.authorTag === 'r18') {
          ids.add(u.uid);
        }
      }
    }
    const list = Array.from(ids);
    memoryCache.set(cacheKey, { data: list, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return list;
  });
}

export async function getCachedUsersForMessaging(excludeUid: string): Promise<AppUser[]> {
  const cacheKey = 'messaging_users_list';
  const cached = memoryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return (cached.data as AppUser[]).filter((u) => u.uid !== excludeUid);
  }

  return dedupeInFlight(cacheKey, async () => {
    const list = await supabaseDb.getUsersForMessaging(100);
    for (const u of list) {
      userProfileCache.set(u.uid, {
        username: u.username || '',
        avatar: u.avatar || '',
        expiresAt: Date.now() + DEFAULT_TTL_MS,
      });
    }
    memoryCache.set(cacheKey, { data: list, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return list.filter((u) => u.uid !== excludeUid);
  });
}

export async function getCachedUserProfilesByIds(
  ids: string[]
): Promise<Record<string, { username: string; avatar: string }>> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  const now = Date.now();
  const result: Record<string, { username: string; avatar: string }> = {};
  const missingIds: string[] = [];

  for (const id of uniqueIds) {
    const hit = userProfileCache.get(id);
    if (hit && hit.expiresAt > now) {
      result[id] = { username: hit.username, avatar: hit.avatar };
    } else {
      missingIds.push(id);
    }
  }

  if (missingIds.length === 0) {
    return result;
  }

  const chunks: string[][] = [];
  for (let i = 0; i < missingIds.length; i += 50) {
    chunks.push(missingIds.slice(i, i + 50));
  }

  await Promise.all(
    chunks.map(async (chunk) => {
      const chunkKey = `user_profiles_${chunk.slice().sort().join(',')}`;
      const fetched = await dedupeInFlight(chunkKey, async () => {
        const users = await supabaseDb.getUsersByIds(chunk);
        const map: Record<string, { username: string; avatar: string }> = {};
        for (const u of users) {
          const profile = {
            username: u.username || '',
            avatar: u.avatar || '',
          };
          map[u.uid] = profile;
          userProfileCache.set(u.uid, {
            ...profile,
            expiresAt: Date.now() + DEFAULT_TTL_MS,
          });
        }
        return map;
      });
      Object.assign(result, fetched);
    })
  );

  return result;
}

export async function getCachedOwnerInfo(): Promise<{ uid: string; username: string; avatar: string } | null> {
  const cacheKey = 'owner_info';
  const cached = memoryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const dirCached = memoryCache.get('authors_directory');
  if (dirCached && dirCached.expiresAt > Date.now()) {
    const foundOwner = (dirCached.data as AppUser[]).find((u) => u.role === 'owner');
    if (foundOwner) {
      const info = {
        uid: foundOwner.uid,
        username: foundOwner.username || 'zhoyilee',
        avatar:
          foundOwner.avatar ||
          'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80',
      };
      memoryCache.set(cacheKey, { data: info, expiresAt: Date.now() + LONG_TTL_MS });
      return info;
    }
  }

  return dedupeInFlight(cacheKey, async () => {
    const owner = await supabaseDb.getOwnerUser();
    if (!owner) return null;
    const info = {
      uid: owner.uid,
      username: owner.username || 'zhoyilee',
      avatar:
        owner.avatar ||
        'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80',
    };
    memoryCache.set(cacheKey, { data: info, expiresAt: Date.now() + LONG_TTL_MS });
    return info;
  });
}

export async function getCachedFollowingIds(userId: string, forceRefresh = false): Promise<string[]> {
  if (!userId) return [];
  const cacheKey = `following_ids_${userId}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as string[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const following = await supabaseDb.getFollowingOfUser(userId, 200);
    const ids = following.map((f) => f.followingId).filter(Boolean);
    memoryCache.set(cacheKey, { data: ids, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return ids;
  });
}

export async function getCachedFollowRelations(
  userId: string,
  forceRefresh = false
): Promise<{ followers: Follow[]; following: Follow[] }> {
  if (!userId) return { followers: [], following: [] };
  const cacheKey = `follow_relations_${userId}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as { followers: Follow[]; following: Follow[] };
  }

  return dedupeInFlight(cacheKey, async () => {
    const [followers, following] = await Promise.all([
      supabaseDb.getFollowersOfAuthor(userId, 200),
      supabaseDb.getFollowingOfUser(userId, 200),
    ]);

    const followingIds = following.map((f) => f.followingId).filter(Boolean);
    memoryCache.set(`following_ids_${userId}`, {
      data: followingIds,
      expiresAt: Date.now() + DEFAULT_TTL_MS,
    });

    const result = { followers, following };
    memoryCache.set(cacheKey, { data: result, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return result;
  });
}

export async function getCachedIsFollowing(
  followerId: string,
  authorId: string,
  forceRefresh = false
): Promise<boolean> {
  if (!followerId || !authorId || followerId === authorId) return false;

  if (!forceRefresh) {
    const listCached = memoryCache.get(`following_ids_${followerId}`);
    if (listCached && listCached.expiresAt > Date.now()) {
      return (listCached.data as string[]).includes(authorId);
    }
    const directCached = memoryCache.get(`is_following_${followerId}_${authorId}`);
    if (directCached && directCached.expiresAt > Date.now()) {
      return Boolean(directCached.data);
    }
  }

  return dedupeInFlight(`is_following_${followerId}_${authorId}`, async () => {
    const exists = await supabaseDb.isFollowingUser(followerId, authorId);
    memoryCache.set(`is_following_${followerId}_${authorId}`, {
      data: exists,
      expiresAt: Date.now() + DEFAULT_TTL_MS,
    });
    return exists;
  });
}

export function updateCachedFollowStatus(
  followerId: string,
  followingId: string,
  isFollowing: boolean,
  followPayload?: Follow
): void {
  if (!followerId || !followingId) return;
  const now = Date.now();
  memoryCache.set(`is_following_${followerId}_${followingId}`, {
    data: isFollowing,
    expiresAt: now + DEFAULT_TTL_MS,
  });

  const idsKey = `following_ids_${followerId}`;
  const idsEntry = memoryCache.get(idsKey);
  if (idsEntry && idsEntry.expiresAt > now) {
    const list = idsEntry.data as string[];
    const updated = isFollowing
      ? Array.from(new Set([...list, followingId]))
      : list.filter((id) => id !== followingId);
    memoryCache.set(idsKey, { data: updated, expiresAt: now + DEFAULT_TTL_MS });
  }

  const authorRelEntry = memoryCache.get(`follow_relations_${followingId}`);
  if (authorRelEntry && authorRelEntry.expiresAt > now) {
    const rel = authorRelEntry.data as { followers: Follow[]; following: Follow[] };
    const nextFollowers = isFollowing
      ? [
          ...(rel.followers || []).filter((f) => f.followerId !== followerId),
          followPayload || {
            id: `${followerId}_${followingId}`,
            followerId,
            followerName: '',
            followerAvatar: '',
            followingId,
            followingName: '',
            followingAvatar: '',
            createdAt: new Date().toISOString(),
          },
        ]
      : (rel.followers || []).filter((f) => f.followerId !== followerId);
    memoryCache.set(`follow_relations_${followingId}`, {
      data: { ...rel, followers: nextFollowers },
      expiresAt: now + DEFAULT_TTL_MS,
    });
  }

  const userRelEntry = memoryCache.get(`follow_relations_${followerId}`);
  if (userRelEntry && userRelEntry.expiresAt > now) {
    const rel = userRelEntry.data as { followers: Follow[]; following: Follow[] };
    const nextFollowing = isFollowing
      ? [
          ...(rel.following || []).filter((f) => f.followingId !== followingId),
          followPayload || {
            id: `${followerId}_${followingId}`,
            followerId,
            followerName: '',
            followerAvatar: '',
            followingId,
            followingName: '',
            followingAvatar: '',
            createdAt: new Date().toISOString(),
          },
        ]
      : (rel.following || []).filter((f) => f.followingId !== followingId);
    memoryCache.set(`follow_relations_${followerId}`, {
      data: { ...rel, following: nextFollowing },
      expiresAt: now + DEFAULT_TTL_MS,
    });
  }
}

export async function getCachedAnnouncements(forceRefresh = false): Promise<Announcement[]> {
  const cacheKey = 'active_announcements';
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as Announcement[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const loaded = await supabaseDb.getActiveAnnouncements(10);
    memoryCache.set(cacheKey, { data: loaded, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return loaded;
  });
}

export function invalidateAnnouncementsCache(): void {
  memoryCache.delete('active_announcements');
}

export async function getCachedUserStreak(userId: string, forceRefresh = false): Promise<UserStreak | null> {
  if (!userId) return null;
  const cacheKey = `user_streak_${userId}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as UserStreak | null;
  }

  return dedupeInFlight(cacheKey, async () => {
    const streak = await supabaseDb.getUserStreak(userId);
    memoryCache.set(cacheKey, { data: streak, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return streak;
  });
}

export function setCachedUserStreak(userId: string, streak: UserStreak | null): void {
  if (!userId) return;
  memoryCache.set(`user_streak_${userId}`, {
    data: streak,
    expiresAt: Date.now() + DEFAULT_TTL_MS,
  });
}

export async function getCachedAuthorApplication(
  userId: string,
  forceRefresh = false
): Promise<AuthorApplication | null> {
  if (!userId) return null;
  const cacheKey = `author_application_${userId}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as AuthorApplication | null;
  }

  return dedupeInFlight(cacheKey, async () => {
    const latest = await supabaseDb.getUserLatestApplication(userId);
    memoryCache.set(cacheKey, { data: latest, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return latest;
  });
}

export function setCachedAuthorApplication(userId: string, app: AuthorApplication | null): void {
  if (!userId) return;
  memoryCache.set(`author_application_${userId}`, {
    data: app,
    expiresAt: Date.now() + DEFAULT_TTL_MS,
  });
}

export async function getCachedUserBookmarks(
  userId: string,
  forceRefresh = false
): Promise<CachedBookmarkItem[]> {
  if (!userId) return [];
  const cacheKey = `user_bookmarks_${userId}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as CachedBookmarkItem[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const items = (await supabaseDb.getUserBookmarks(userId, 100)) as CachedBookmarkItem[];
    memoryCache.set(cacheKey, { data: items, expiresAt: Date.now() + DEFAULT_TTL_MS });

    for (const item of items) {
      if (item.postId) {
        const st = item.state || item.status || 'want';
        memoryCache.set(`bookmark_state_${userId}_${item.postId}`, {
          data: st,
          expiresAt: Date.now() + DEFAULT_TTL_MS,
        });
      }
    }
    return items;
  });
}

export async function getCachedPostBookmarkState(
  userId: string,
  postId: string,
  forceRefresh = false
): Promise<'none' | 'want' | 'reading' | 'read'> {
  if (!userId || !postId) return 'none';

  if (!forceRefresh) {
    const direct = memoryCache.get(`bookmark_state_${userId}_${postId}`);
    if (direct && direct.expiresAt > Date.now()) {
      return direct.data as 'none' | 'want' | 'reading' | 'read';
    }
    const listCached = memoryCache.get(`user_bookmarks_${userId}`);
    if (listCached && listCached.expiresAt > Date.now()) {
      const found = (listCached.data as CachedBookmarkItem[]).find((b) => b.postId === postId);
      const st = found ? found.state || found.status || 'want' : 'none';
      memoryCache.set(`bookmark_state_${userId}_${postId}`, {
        data: st,
        expiresAt: Date.now() + DEFAULT_TTL_MS,
      });
      return st;
    }
  }

  return dedupeInFlight(`bookmark_state_${userId}_${postId}`, async () => {
    const st = await supabaseDb.getBookmarkState(userId, postId);
    memoryCache.set(`bookmark_state_${userId}_${postId}`, {
      data: st,
      expiresAt: Date.now() + DEFAULT_TTL_MS,
    });
    return st;
  });
}

export function upsertCachedUserBookmark(userId: string, bookmark: CachedBookmarkItem): void {
  if (!userId || !bookmark.postId) return;
  const now = Date.now();
  const st = bookmark.state || bookmark.status || 'want';
  memoryCache.set(`bookmark_state_${userId}_${bookmark.postId}`, {
    data: st,
    expiresAt: now + DEFAULT_TTL_MS,
  });

  const listKey = `user_bookmarks_${userId}`;
  const listEntry = memoryCache.get(listKey);
  if (listEntry && listEntry.expiresAt > now) {
    const existing = listEntry.data as CachedBookmarkItem[];
    const filtered = existing.filter((b) => b.id !== bookmark.id && b.postId !== bookmark.postId);
    const updated = [bookmark, ...filtered];
    memoryCache.set(listKey, { data: updated, expiresAt: now + DEFAULT_TTL_MS });
  }
}

export function removeCachedUserBookmark(userId: string, bookmarkIdOrPostId: string): void {
  if (!userId || !bookmarkIdOrPostId) return;
  const now = Date.now();
  const postId = bookmarkIdOrPostId.startsWith(`${userId}_`)
    ? bookmarkIdOrPostId.slice(userId.length + 1)
    : bookmarkIdOrPostId;
  const docId = `${userId}_${postId}`;

  memoryCache.set(`bookmark_state_${userId}_${postId}`, {
    data: 'none',
    expiresAt: now + DEFAULT_TTL_MS,
  });

  const listKey = `user_bookmarks_${userId}`;
  const listEntry = memoryCache.get(listKey);
  if (listEntry && listEntry.expiresAt > now) {
    const existing = listEntry.data as CachedBookmarkItem[];
    memoryCache.set(listKey, {
      data: existing.filter((b) => b.id !== docId && b.postId !== postId),
      expiresAt: now + DEFAULT_TTL_MS,
    });
  }
}

export async function getCachedUserHistory(
  userId: string,
  forceRefresh = false
): Promise<CachedHistoryItem[]> {
  if (!userId) return [];
  const cacheKey = `user_history_${userId}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as CachedHistoryItem[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const items = (await supabaseDb.getUserHistory(userId, 100)) as CachedHistoryItem[];
    memoryCache.set(cacheKey, { data: items, expiresAt: Date.now() + DEFAULT_TTL_MS });
    for (const item of items) {
      if (item.postId) {
        setCachedHistoryProgress(userId, item.postId, item.progress || 0);
      }
    }
    return items;
  });
}

export function upsertCachedUserHistory(userId: string, item: CachedHistoryItem): void {
  if (!userId || !item.postId) return;
  const now = Date.now();
  setCachedHistoryProgress(userId, item.postId, item.progress || 0);

  const listKey = `user_history_${userId}`;
  const listEntry = memoryCache.get(listKey);
  if (listEntry && listEntry.expiresAt > now) {
    const existing = listEntry.data as CachedHistoryItem[];
    const filtered = existing.filter((h) => h.id !== item.id && h.postId !== item.postId);
    memoryCache.set(listKey, { data: [item, ...filtered], expiresAt: now + DEFAULT_TTL_MS });
  }
}

export function removeCachedUserHistory(userId: string, historyId: string): void {
  if (!userId || !historyId) return;
  const listKey = `user_history_${userId}`;
  const listEntry = memoryCache.get(listKey);
  if (listEntry && listEntry.expiresAt > Date.now()) {
    const existing = listEntry.data as CachedHistoryItem[];
    memoryCache.set(listKey, {
      data: existing.filter((h) => h.id !== historyId),
      expiresAt: Date.now() + DEFAULT_TTL_MS,
    });
  }
}

export async function getCachedPostComments(postId: string, forceRefresh = false): Promise<Comment[]> {
  if (!postId) return [];
  const cacheKey = `post_comments_${postId}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as Comment[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const loaded = await supabaseDb.getPostComments(postId, 60);
    memoryCache.set(cacheKey, { data: loaded, expiresAt: Date.now() + SHORT_TTL_MS });
    return loaded;
  });
}

export function setCachedPostComments(postId: string, comments: Comment[]): void {
  if (!postId) return;
  memoryCache.set(`post_comments_${postId}`, {
    data: comments,
    expiresAt: Date.now() + SHORT_TTL_MS,
  });
}

export async function getCachedPostReviews(postId: string, forceRefresh = false): Promise<ShortReview[]> {
  if (!postId) return [];
  const cacheKey = `post_reviews_${postId}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as ShortReview[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const loaded = await supabaseDb.getPostReviews(postId, 30);
    loaded.sort((a, b) => {
      if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
    memoryCache.set(cacheKey, { data: loaded, expiresAt: Date.now() + SHORT_TTL_MS });
    return loaded;
  });
}

export function setCachedPostReviews(postId: string, reviews: ShortReview[]): void {
  if (!postId) return;
  memoryCache.set(`post_reviews_${postId}`, {
    data: reviews,
    expiresAt: Date.now() + SHORT_TTL_MS,
  });
}

export async function getCachedPostQuestions(
  postId: string,
  forceRefresh = false
): Promise<AuthorQuestion[]> {
  if (!postId) return [];
  const cacheKey = `post_questions_${postId}`;
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as AuthorQuestion[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const loaded = await supabaseDb.getPostQuestions(postId, 30);
    memoryCache.set(cacheKey, { data: loaded, expiresAt: Date.now() + SHORT_TTL_MS });
    return loaded;
  });
}

export function setCachedPostQuestions(postId: string, questions: AuthorQuestion[]): void {
  if (!postId) return;
  memoryCache.set(`post_questions_${postId}`, {
    data: questions,
    expiresAt: Date.now() + SHORT_TTL_MS,
  });
}

export async function getCachedActiveCpPoll(forceRefresh = false): Promise<CPVoteTheme | null> {
  const cacheKey = 'active_cp_poll';
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as CPVoteTheme | null;
  }

  return dedupeInFlight(cacheKey, async () => {
    const poll = await supabaseDb.getActiveCpPoll();
    memoryCache.set(cacheKey, { data: poll, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return poll;
  });
}

export function setCachedActiveCpPoll(poll: CPVoteTheme | null): void {
  memoryCache.set('active_cp_poll', {
    data: poll,
    expiresAt: Date.now() + DEFAULT_TTL_MS,
  });
}

export async function getCachedStoryBounties(forceRefresh = false): Promise<StoryBounty[]> {
  const cacheKey = 'story_bounties';
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as StoryBounty[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const loaded = await supabaseDb.getStoryBounties(40);
    memoryCache.set(cacheKey, { data: loaded, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return loaded;
  });
}

export function setCachedStoryBounties(bounties: StoryBounty[]): void {
  memoryCache.set('story_bounties', {
    data: bounties,
    expiresAt: Date.now() + DEFAULT_TTL_MS,
  });
}

export async function getCachedActiveCampaignEvents(forceRefresh = false): Promise<CampaignEvent[]> {
  const cacheKey = 'active_campaign_events';
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as CampaignEvent[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const loaded = await supabaseDb.getActiveCampaignEvents(20);
    memoryCache.set(cacheKey, { data: loaded, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return loaded;
  });
}

export function setCachedActiveCampaignEvents(events: CampaignEvent[]): void {
  memoryCache.set('active_campaign_events', {
    data: events,
    expiresAt: Date.now() + DEFAULT_TTL_MS,
  });
}

export function invalidateCampaignEventsCache(): void {
  memoryCache.delete('active_campaign_events');
}

export async function getCachedBooklists(
  userId?: string,
  personalOnly = false,
  forceRefresh = false
): Promise<Booklist[]> {
  const cacheKey = personalOnly && userId ? `booklists_user_${userId}` : 'booklists_public';
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as Booklist[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const loaded = await supabaseDb.getBooklists(userId, personalOnly, 30);
    memoryCache.set(cacheKey, { data: loaded, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return loaded;
  });
}

export function setCachedBooklists(booklists: Booklist[], userId?: string, personalOnly = false): void {
  const cacheKey = personalOnly && userId ? `booklists_user_${userId}` : 'booklists_public';
  memoryCache.set(cacheKey, {
    data: booklists,
    expiresAt: Date.now() + DEFAULT_TTL_MS,
  });
}

export async function getCachedTopFans(
  forceRefresh = false
): Promise<{ userId: string; username: string; avatar: string; score: number }[]> {
  const cacheKey = 'top_fans_list';
  const cached = memoryCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data as { userId: string; username: string; avatar: string; score: number }[];
  }

  return dedupeInFlight(cacheKey, async () => {
    const recentComments = await supabaseDb.getRecentComments(200);
    const counts: Record<string, { username: string; avatar: string; score: number }> = {};

    for (const comment of recentComments) {
      const uid = comment.userId;
      if (!uid) continue;
      if (!counts[uid]) {
        counts[uid] = {
          username: comment.username || '匿名读者',
          avatar: comment.avatar || '',
          score: 0,
        };
      }
      counts[uid].score += 10;
    }

    const compiled = Object.entries(counts)
      .map(([uid, data]) => ({ userId: uid, ...data }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);

    memoryCache.set(cacheKey, { data: compiled, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return compiled;
  });
}

export async function getCachedReadingMinutes(userId: string): Promise<number> {
  if (!userId) return 0;
  const cacheKey = `reading_minutes_${userId}`;
  const cached = memoryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data as number;
  }

  return dedupeInFlight(cacheKey, async () => {
    const stats = await supabaseDb.getReadingTimeStats(userId);
    const total = stats ? Number(stats.totalMinutes || 0) : 0;
    memoryCache.set(cacheKey, { data: total, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return total;
  });
}

export function bumpCachedReadingMinutes(userId: string, deltaMinutes: number): void {
  if (!userId || deltaMinutes <= 0) return;
  const cacheKey = `reading_minutes_${userId}`;
  const cached = memoryCache.get(cacheKey);
  const current = cached ? Number(cached.data || 0) : 0;
  memoryCache.set(cacheKey, { data: current + deltaMinutes, expiresAt: Date.now() + DEFAULT_TTL_MS });
}

export function hasCountedPostView(postId: string): boolean {
  if (!postId) return true;
  const todayKey = `viewed_posts_v2_${getLocalDateKey()}`;
  try {
    const raw = safeLocalStorage.getItem(todayKey) || safeSessionStorage.getItem('viewed_post_ids');
    if (!raw) return false;
    const list = JSON.parse(raw) as string[];
    return Array.isArray(list) && list.includes(postId);
  } catch {
    return false;
  }
}

export function markPostViewCounted(postId: string): void {
  if (!postId) return;
  const todayKey = `viewed_posts_v2_${getLocalDateKey()}`;
  try {
    const raw = safeLocalStorage.getItem(todayKey);
    const list: string[] = raw ? JSON.parse(raw) : [];
    if (!list.includes(postId)) {
      const next = [...list.slice(-199), postId];
      safeLocalStorage.setItem(todayKey, JSON.stringify(next));
    }
  } catch {
    // Ignore storage quota errors
  }
}

const HISTORY_TOUCH_COOLDOWN_MS = 10 * 60 * 1000;

export function shouldTouchPostHistory(userId: string, postId: string): boolean {
  if (!userId || !postId) return false;
  const key = `history_touch_${userId}_${postId}`;
  const lastRaw = safeLocalStorage.getItem(key) || safeSessionStorage.getItem(key);
  if (!lastRaw) return true;
  const elapsed = Date.now() - Number(lastRaw);
  return Number.isNaN(elapsed) || elapsed > HISTORY_TOUCH_COOLDOWN_MS;
}

export function markPostHistoryTouched(userId: string, postId: string): void {
  if (!userId || !postId) return;
  safeLocalStorage.setItem(`history_touch_${userId}_${postId}`, String(Date.now()));
}

export function getCachedHistoryProgress(userId: string, postId: string): number | null {
  if (!userId || !postId) return null;
  const raw = safeLocalStorage.getItem(`history_progress_${userId}_${postId}`);
  if (raw === null) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export function setCachedHistoryProgress(userId: string, postId: string, progress: number): void {
  if (!userId || !postId) return;
  safeLocalStorage.setItem(`history_progress_${userId}_${postId}`, String(Math.round(progress)));
}

export function clearClientDataCache(): void {
  memoryCache.clear();
  postsByIdMap.clear();
  postsByIdTimestamps.clear();
  userProfileCache.clear();
  publishedPoolCachedAt = 0;
  publishedPoolIsComplete = false;
  homePostsCacheVersion += 1;
}
