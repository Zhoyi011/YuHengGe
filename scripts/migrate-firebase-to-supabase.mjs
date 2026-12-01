#!/usr/bin/env node
/**
 * Firebase Firestore JSON -> Supabase PostgreSQL Seed SQL Migrator
 *
 * Usage:
 *   node scripts/migrate-firebase-to-supabase.mjs --input=./firebase-export --out=./supabase/seed-migrated.sql
 *
 * Supports exported JSON files named `<collection>.json` inside `--input` (array of docs
 * or object keyed by docId), preserving all historical Firebase document IDs so that
 * when users sign in with Supabase Google OAuth, `claim_or_create_user_profile()` binds
 * their verified email to their existing `users` row and preserves all authored posts,
 * series, booklists, follows, comments, bookmarks, and roles.
 */

import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = { input: './firebase-export', out: './supabase/seed-migrated.sql' };
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--input=')) args.input = arg.slice('--input='.length);
    else if (arg.startsWith('--out=')) args.out = arg.slice('--out='.length);
  }
  return args;
}

function toIsoTimestamp(val, fallback = null) {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'string') {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
  }
  if (typeof val === 'number') {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
  }
  if (typeof val === 'object') {
    const sec = val._seconds ?? val.seconds;
    const ns = val._nanoseconds ?? val.nanoseconds ?? 0;
    if (typeof sec === 'number') {
      return new Date(sec * 1000 + Math.floor(ns / 1e6)).toISOString();
    }
  }
  return fallback;
}

function sqlStr(val) {
  if (val === undefined || val === null) return 'NULL';
  const s = String(val).replace(/\u0000/g, '').replace(/'/g, "''");
  return `'${s}'`;
}

function sqlBool(val, def = false) {
  if (val === undefined || val === null) return def ? 'TRUE' : 'FALSE';
  return Boolean(val) ? 'TRUE' : 'FALSE';
}

function sqlInt(val, def = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? String(Math.trunc(n)) : String(def);
}

function sqlNum(val, def = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? String(n) : String(def);
}

function sqlTextArray(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return "'{}'::text[]";
  const items = arr.map((item) => sqlStr(item)).join(', ');
  return `ARRAY[${items}]::text[]`;
}

function sqlJsonb(val, fallback = '[]') {
  const safe = val === undefined || val === null ? JSON.parse(fallback) : val;
  const serialized = JSON.stringify(safe).replace(/\u0000/g, '').replace(/'/g, "''");
  return `'${serialized}'::jsonb`;
}

function sqlTs(val, fallbackNow = false) {
  const iso = toIsoTimestamp(val, fallbackNow ? new Date().toISOString() : null);
  return iso ? `${sqlStr(iso)}::timestamptz` : 'NULL';
}

function normalizeCollectionDocs(raw) {
  if (Array.isArray(raw)) {
    return raw.map((item, idx) => ({
      id: String(item.id || item._id || item.firebaseUid || item.userId || `migrated_${idx}`),
      ...item,
    }));
  }
  if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.documents)) {
      return normalizeCollectionDocs(raw.documents);
    }
    return Object.entries(raw).map(([id, doc]) => ({
      id: String((doc && (doc.id || doc.firebaseUid)) || id),
      ...(doc || {}),
    }));
  }
  return [];
}

const COLLECTION_MAPPERS = {
  users: {
    table: 'public.users',
    conflictKey: '(id)',
    columns: [
      'id', 'auth_id', 'email', 'username', 'birthday', 'avatar', 'role',
      'created_at', 'onboarded', 'filter_r18', 'auto_blur_r18', 'status',
      'level', 'update_plan', 'last_punch_in', 'punch_in_streak',
      'last_check_in_date', 'streak_days', 'badges', 'age_confirmed', 'is_muted',
    ],
    mapRow: (d) => [
      sqlStr(d.firebaseUid || d.uid || d.id),
      'NULL::uuid',
      sqlStr((d.email || '').toLowerCase().trim()),
      sqlStr(d.username || '读者'),
      sqlStr(d.birthday || ''),
      sqlStr(d.avatar || ''),
      sqlStr(['reader', 'author', 'owner'].includes(d.role) ? d.role : 'reader'),
      sqlTs(d.createdAt, true),
      sqlBool(d.onboarded, false),
      sqlBool(d.filterR18, true),
      sqlBool(d.autoBlurR18, true),
      sqlStr(d.status === 'frozen' ? 'frozen' : 'active'),
      sqlStr(['normal', 'signed', 'vip'].includes(d.level) ? d.level : 'normal'),
      sqlStr(d.updatePlan || ''),
      sqlStr(d.lastPunchIn || null),
      sqlInt(d.punchInStreak, 0),
      sqlStr(d.lastCheckInDate || null),
      sqlInt(d.streakDays, 0),
      sqlTextArray(d.badges),
      sqlBool(d.ageConfirmed, false),
      sqlBool(d.isMuted, false),
    ],
  },
  posts: {
    table: 'public.posts',
    conflictKey: '(id)',
    columns: [
      'id', 'title', 'content', 'author_id', 'author_name', 'author_avatar',
      'images', 'cover_image', 'likes', 'likers', 'status', 'created_at',
      'updated_at', 'is_r18', 'tags', 'is_pinned', 'is_recommended',
      'recommended_at', 'publish_at', 'last_edited_at', 'views', 'collects',
      'short_id', 'series_id', 'series_title', 'series_order', 'min_level',
    ],
    mapRow: (d) => [
      sqlStr(d.id),
      sqlStr(d.title || '无题'),
      sqlStr(d.content || ''),
      sqlStr(d.authorId || ''),
      sqlStr(d.authorName || ''),
      sqlStr(d.authorAvatar || ''),
      sqlTextArray(d.images),
      sqlStr(d.coverImage || ''),
      sqlInt(d.likes, 0),
      sqlTextArray(d.likers),
      sqlStr(d.status === 'published' ? 'published' : 'draft'),
      sqlTs(d.createdAt, true),
      sqlTs(d.updatedAt || d.createdAt, true),
      sqlBool(d.isR18, false),
      sqlTextArray(d.tags),
      sqlBool(d.isPinned, false),
      sqlBool(d.isRecommended, false),
      sqlTs(d.recommendedAt, false),
      sqlTs(d.publishAt, false),
      sqlTs(d.lastEditedAt, false),
      sqlInt(d.views, 0),
      sqlInt(d.collects, 0),
      sqlStr(d.shortId || null),
      sqlStr(d.seriesId || null),
      sqlStr(d.seriesTitle || null),
      d.seriesOrder !== undefined && d.seriesOrder !== null ? sqlInt(d.seriesOrder, 1) : 'NULL',
      sqlInt(d.minLevel, 1),
    ],
  },
  series: {
    table: 'public.series',
    conflictKey: '(id)',
    columns: [
      'id', 'author_id', 'author_name', 'title', 'description',
      'cover_image', 'status', 'has_r18_content', 'posts_count', 'created_at', 'updated_at',
    ],
    mapRow: (d) => [
      sqlStr(d.id),
      sqlStr(d.authorId || ''),
      sqlStr(d.authorName || ''),
      sqlStr(d.title || ''),
      sqlStr(d.description || ''),
      sqlStr(d.coverImage || ''),
      sqlStr(['ongoing', 'completed', 'hiatus'].includes(d.status) ? d.status : 'ongoing'),
      sqlBool(d.hasR18Content, false),
      sqlInt(d.postsCount, 0),
      sqlTs(d.createdAt, true),
      sqlTs(d.updatedAt || d.createdAt, true),
    ],
  },
  follows: {
    table: 'public.follows',
    conflictKey: '(id)',
    columns: [
      'id', 'follower_id', 'follower_name', 'follower_avatar',
      'following_id', 'following_name', 'following_avatar', 'created_at',
    ],
    mapRow: (d) => [
      sqlStr(d.id || `${d.followerId}_${d.followingId}`),
      sqlStr(d.followerId || ''),
      sqlStr(d.followerName || ''),
      sqlStr(d.followerAvatar || ''),
      sqlStr(d.followingId || ''),
      sqlStr(d.followingName || ''),
      sqlStr(d.followingAvatar || ''),
      sqlTs(d.createdAt, true),
    ],
  },
  notifications: {
    table: 'public.notifications',
    conflictKey: '(id)',
    columns: [
      'id', 'recipient_id', 'sender_id', 'sender_name', 'sender_avatar',
      'type', 'title', 'body', 'post_id', 'post_title', 'read', 'created_at',
    ],
    mapRow: (d) => [
      sqlStr(d.id),
      sqlStr(d.recipientId || ''),
      sqlStr(d.senderId || ''),
      sqlStr(d.senderName || ''),
      sqlStr(d.senderAvatar || ''),
      sqlStr(d.type || 'system'),
      sqlStr(d.title || ''),
      sqlStr(d.body || ''),
      sqlStr(d.postId || null),
      sqlStr(d.postTitle || null),
      sqlBool(d.read, false),
      sqlTs(d.createdAt, true),
    ],
  },
  bookmarks: {
    table: 'public.bookmarks',
    conflictKey: '(id)',
    columns: [
      'id', 'user_id', 'post_id', 'post_title', 'author_name', 'post_author',
      'cover_image', 'post_cover', 'state', 'status', 'is_r18', 'progress', 'updated_at',
    ],
    mapRow: (d) => {
      const stateVal = ['want', 'reading', 'read'].includes(d.state || d.status)
        ? (d.state || d.status)
        : 'want';
      return [
        sqlStr(d.id || `${d.userId}_${d.postId}`),
        sqlStr(d.userId || ''),
        sqlStr(d.postId || ''),
        sqlStr(d.postTitle || ''),
        sqlStr(d.authorName || d.postAuthor || ''),
        sqlStr(d.postAuthor || d.authorName || ''),
        sqlStr(d.coverImage || d.postCover || ''),
        sqlStr(d.postCover || d.coverImage || ''),
        sqlStr(stateVal),
        sqlStr(stateVal),
        sqlBool(d.isR18, false),
        sqlNum(d.progress, 0),
        sqlTs(d.updatedAt, true),
      ];
    },
  },
  history: {
    table: 'public.history',
    conflictKey: '(id)',
    columns: ['id', 'user_id', 'post_id', 'post_title', 'author_name', 'cover_image', 'is_r18', 'progress', 'updated_at'],
    mapRow: (d) => [
      sqlStr(d.id || `${d.userId}_${d.postId}`),
      sqlStr(d.userId || ''),
      sqlStr(d.postId || ''),
      sqlStr(d.postTitle || ''),
      sqlStr(d.authorName || ''),
      sqlStr(d.coverImage || ''),
      sqlBool(d.isR18, false),
      sqlNum(d.progress, 0),
      sqlTs(d.updatedAt, true),
    ],
  },
  reports: {
    table: 'public.reports',
    conflictKey: '(id)',
    columns: ['id', 'post_id', 'post_title', 'reporter_id', 'reporter_name', 'reason', 'details', 'status', 'created_at'],
    mapRow: (d) => [
      sqlStr(d.id),
      sqlStr(d.postId || ''),
      sqlStr(d.postTitle || ''),
      sqlStr(d.reporterId || ''),
      sqlStr(d.reporterName || ''),
      sqlStr(d.reason || ''),
      sqlStr(d.details || ''),
      sqlStr(['pending', 'resolved', 'invalid'].includes(d.status) ? d.status : 'pending'),
      sqlTs(d.createdAt, true),
    ],
  },
  author_applications: {
    table: 'public.author_applications',
    conflictKey: '(id)',
    columns: ['id', 'user_id', 'username', 'email', 'bio', 'sample_content', 'status', 'reject_reason', 'created_at'],
    mapRow: (d) => [
      sqlStr(d.id || d.userId),
      sqlStr(d.userId || d.id),
      sqlStr(d.username || ''),
      sqlStr(d.email || ''),
      sqlStr(d.bio || ''),
      sqlStr(d.sampleContent || ''),
      sqlStr(['pending', 'approved', 'rejected'].includes(d.status) ? d.status : 'pending'),
      sqlStr(d.rejectReason || null),
      sqlTs(d.createdAt, true),
    ],
  },
  writing_subscriptions: {
    table: 'public.writing_subscriptions',
    conflictKey: '(id)',
    columns: ['id', 'user_id', 'username', 'author_id', 'author_name', 'created_at'],
    mapRow: (d) => [
      sqlStr(d.id || `${d.userId}_${d.authorId}`),
      sqlStr(d.userId || ''),
      sqlStr(d.username || ''),
      sqlStr(d.authorId || ''),
      sqlStr(d.authorName || ''),
      sqlTs(d.createdAt, true),
    ],
  },
  comments: {
    table: 'public.comments',
    conflictKey: '(id)',
    columns: ['id', 'post_id', 'user_id', 'username', 'avatar', 'content', 'created_at', 'replies'],
    mapRow: (d) => [
      sqlStr(d.id),
      sqlStr(d.postId || ''),
      sqlStr(d.userId || ''),
      sqlStr(d.username || ''),
      sqlStr(d.avatar || ''),
      sqlStr(d.content || ''),
      sqlTs(d.createdAt, true),
      sqlJsonb(d.replies, '[]'),
    ],
  },
  messages: {
    table: 'public.messages',
    conflictKey: '(id)',
    columns: [
      'id', 'sender_id', 'sender_name', 'sender_avatar',
      'recipient_id', 'recipient_name', 'recipient_avatar',
      'body', 'created_at', 'read', 'is_silent',
    ],
    mapRow: (d) => [
      sqlStr(d.id),
      sqlStr(d.senderId || ''),
      sqlStr(d.senderName || ''),
      sqlStr(d.senderAvatar || ''),
      sqlStr(d.recipientId || ''),
      sqlStr(d.recipientName || ''),
      sqlStr(d.recipientAvatar || ''),
      sqlStr(d.body || ''),
      sqlTs(d.createdAt, true),
      sqlBool(d.read, false),
      sqlBool(d.isSilent, false),
    ],
  },
  announcements: {
    table: 'public.announcements',
    conflictKey: '(id)',
    columns: ['id', 'title', 'content', 'created_at', 'active'],
    mapRow: (d) => [
      sqlStr(d.id),
      sqlStr(d.title || ''),
      sqlStr(d.content || ''),
      sqlTs(d.createdAt, true),
      sqlBool(d.active, true),
    ],
  },
  short_reviews: {
    table: 'public.short_reviews',
    conflictKey: '(id)',
    columns: ['id', 'post_id', 'user_id', 'username', 'avatar', 'content', 'is_featured', 'created_at'],
    mapRow: (d) => [
      sqlStr(d.id),
      sqlStr(d.postId || ''),
      sqlStr(d.userId || ''),
      sqlStr(d.username || ''),
      sqlStr(d.avatar || ''),
      sqlStr(d.content || ''),
      sqlBool(d.isFeatured, false),
      sqlTs(d.createdAt, true),
    ],
  },
  questions: {
    table: 'public.questions',
    conflictKey: '(id)',
    columns: ['id', 'post_id', 'user_id', 'username', 'avatar', 'question', 'answer', 'answered_at', 'created_at'],
    mapRow: (d) => [
      sqlStr(d.id),
      sqlStr(d.postId || ''),
      sqlStr(d.userId || ''),
      sqlStr(d.username || ''),
      sqlStr(d.avatar || ''),
      sqlStr(d.question || ''),
      sqlStr(d.answer || null),
      sqlTs(d.answeredAt, false),
      sqlTs(d.createdAt, true),
    ],
  },
  story_bounties: {
    table: 'public.story_bounties',
    conflictKey: '(id)',
    columns: ['id', 'user_id', 'username', 'avatar', 'title', 'description', 'reward_amount', 'status', 'claims', 'created_at'],
    mapRow: (d) => [
      sqlStr(d.id),
      sqlStr(d.userId || ''),
      sqlStr(d.username || ''),
      sqlStr(d.avatar || ''),
      sqlStr(d.title || ''),
      sqlStr(d.description || ''),
      sqlInt(d.rewardAmount, 50),
      sqlStr(['open', 'fulfilled', 'closed'].includes(d.status) ? d.status : 'open'),
      sqlJsonb(d.claims, '[]'),
      sqlTs(d.createdAt, true),
    ],
  },
  cp_polls: {
    table: 'public.cp_polls',
    conflictKey: '(id)',
    columns: ['id', 'title', 'description', 'is_active', 'candidates', 'created_at'],
    mapRow: (d) => [
      sqlStr(d.id),
      sqlStr(d.title || ''),
      sqlStr(d.description || ''),
      sqlBool(d.isActive, true),
      sqlJsonb(d.candidates, '[]'),
      sqlTs(d.createdAt, true),
    ],
  },
  cp_candidates: {
    table: 'public.cp_candidates',
    conflictKey: '(id)',
    columns: ['id', 'title', 'sub_title', 'quote', 'votes_count', 'tags', 'created_at'],
    mapRow: (d) => [
      sqlStr(d.id),
      sqlStr(d.title || ''),
      sqlStr(d.subTitle || ''),
      sqlStr(d.quote || ''),
      sqlInt(d.votesCount, 0),
      sqlTextArray(d.tags),
      sqlTs(d.createdAt, true),
    ],
  },
  cp_voter_logs: {
    table: 'public.cp_voter_logs',
    conflictKey: '(id)',
    columns: ['id', 'candidate_id', 'poll_id', 'user_id', 'username', 'voted_at'],
    mapRow: (d) => [
      sqlStr(d.id || `${d.pollId || ''}_${d.userId}`),
      sqlStr(d.candidateId || ''),
      sqlStr(d.pollId || ''),
      sqlStr(d.userId || ''),
      sqlStr(d.username || ''),
      sqlTs(d.votedAt, true),
    ],
  },
  user_streaks: {
    table: 'public.user_streaks',
    conflictKey: '(id)',
    columns: ['id', 'user_id', 'username', 'streak_count', 'last_checked_in', 'history', 'badges', 'updated_at'],
    mapRow: (d) => [
      sqlStr(d.id || d.userId),
      sqlStr(d.userId || d.id),
      sqlStr(d.username || ''),
      sqlInt(d.streakCount, 0),
      sqlStr(d.lastCheckedIn || ''),
      sqlTextArray(d.history),
      sqlTextArray(d.badges),
      sqlTs(d.updatedAt, true),
    ],
  },
  booklists: {
    table: 'public.booklists',
    conflictKey: '(id)',
    columns: ['id', 'user_id', 'username', 'user_avatar', 'title', 'description', 'post_ids', 'posts_info', 'likes', 'likers', 'created_at'],
    mapRow: (d) => [
      sqlStr(d.id),
      sqlStr(d.userId || ''),
      sqlStr(d.username || ''),
      sqlStr(d.userAvatar || ''),
      sqlStr(d.title || ''),
      sqlStr(d.description || ''),
      sqlTextArray(d.postIds),
      sqlJsonb(d.postsInfo, '[]'),
      sqlInt(d.likes, 0),
      sqlTextArray(d.likers),
      sqlTs(d.createdAt, true),
    ],
  },
  campaign_events: {
    table: 'public.campaign_events',
    conflictKey: '(id)',
    columns: ['id', 'title', 'description', 'type', 'rules', 'start_date', 'end_date', 'is_active', 'participant_count', 'participants', 'rewards', 'created_at'],
    mapRow: (d) => [
      sqlStr(d.id),
      sqlStr(d.title || ''),
      sqlStr(d.description || ''),
      sqlStr(d.type || 'reading_challenge'),
      sqlStr(d.rules || ''),
      sqlStr(d.startDate || ''),
      sqlStr(d.endDate || ''),
      sqlBool(d.isActive, true),
      sqlInt(d.participantCount, 0),
      sqlTextArray(d.participants),
      sqlStr(d.rewards || ''),
      sqlTs(d.createdAt, true),
    ],
  },
  reading_time_stats: {
    table: 'public.reading_time_stats',
    conflictKey: '(id)',
    columns: ['id', 'user_id', 'total_minutes', 'monthly_minutes', 'weekly_minutes', 'last_read_date', 'history'],
    mapRow: (d) => [
      sqlStr(d.id || d.userId),
      sqlStr(d.userId || d.id),
      sqlInt(d.totalMinutes, 0),
      sqlInt(d.monthlyMinutes, 0),
      sqlInt(d.weeklyMinutes, 0),
      sqlStr(d.lastReadDate || ''),
      sqlJsonb(d.history, '{}'),
    ],
  },
  user_night_owl_counts: {
    table: 'public.user_night_owl_counts',
    conflictKey: '(user_id)',
    columns: ['user_id', 'count'],
    mapRow: (d) => [
      sqlStr(d.userId || d.id),
      sqlInt(d.count, 0),
    ],
  },
};

function main() {
  const { input, out } = parseArgs(process.argv);
  const absInput = path.resolve(process.cwd(), input);
  const absOut = path.resolve(process.cwd(), out);

  if (!fs.existsSync(absInput)) {
    console.error(`Input directory not found: ${absInput}`);
    console.error('Export your Firestore collections as JSON files (e.g. users.json, posts.json) into that directory.');
    process.exit(1);
  }

  const lines = [
    '-- Auto-generated Firebase Firestore -> Supabase PostgreSQL seed file',
    `-- Generated at ${new Date().toISOString()}`,
    'BEGIN;',
    '',
  ];

  let totalDocs = 0;

  for (const [collectionName, mapper] of Object.entries(COLLECTION_MAPPERS)) {
    const filePath = path.join(absInput, `${collectionName}.json`);
    if (!fs.existsSync(filePath)) continue;

    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const docs = normalizeCollectionDocs(raw);
    if (docs.length === 0) continue;

    lines.push(`-- Collection: ${collectionName} (${docs.length} rows)`);
    for (const doc of docs) {
      const values = mapper.mapRow(doc);
      const colList = mapper.columns.join(', ');
      const updateSet = mapper.columns
        .filter((col) => `(${col})` !== mapper.conflictKey && col !== 'auth_id')
        .map((col) => `${col} = EXCLUDED.${col}`)
        .join(', ');

      lines.push(
        `INSERT INTO ${mapper.table} (${colList}) VALUES (${values.join(', ')}) ` +
        `ON CONFLICT ${mapper.conflictKey} DO UPDATE SET ${updateSet};`
      );
      totalDocs += 1;
    }
    lines.push('');
  }

  lines.push('COMMIT;');
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, `${lines.join('\n')}\n`, 'utf8');
  console.log(`Generated ${absOut} with ${totalDocs} migrated records.`);
}

main();
