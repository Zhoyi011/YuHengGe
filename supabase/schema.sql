-- ============================================================================
-- 欲衡阁 (YuHengGe) · Supabase PostgreSQL Schema, RLS, RPCs & Realtime
-- 在 Supabase Dashboard -> SQL Editor 中完整粘贴并执行本脚本
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Core Tables (24 collections migrated from Firestore)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  auth_id UUID UNIQUE,
  email TEXT,
  username TEXT NOT NULL DEFAULT '读者',
  birthday TEXT DEFAULT '',
  avatar TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'reader' CHECK (role IN ('reader', 'author', 'owner')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  onboarded BOOLEAN NOT NULL DEFAULT FALSE,
  filter_r18 BOOLEAN NOT NULL DEFAULT TRUE,
  auto_blur_r18 BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'frozen')),
  level TEXT NOT NULL DEFAULT 'normal' CHECK (level IN ('normal', 'signed', 'vip')),
  update_plan TEXT DEFAULT '',
  last_punch_in TEXT,
  punch_in_streak INT NOT NULL DEFAULT 0,
  last_check_in_date TEXT,
  streak_days INT NOT NULL DEFAULT 0,
  badges TEXT[] NOT NULL DEFAULT '{}',
  age_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  is_muted BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_users_auth_id ON public.users (auth_id);
CREATE INDEX IF NOT EXISTS idx_users_lower_email ON public.users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_role ON public.users (role);

CREATE TABLE IF NOT EXISTS public.posts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  author_avatar TEXT DEFAULT '',
  images TEXT[] NOT NULL DEFAULT '{}',
  cover_image TEXT DEFAULT '',
  likes INT NOT NULL DEFAULT 0,
  likers TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_r18 BOOLEAN NOT NULL DEFAULT FALSE,
  tags TEXT[] NOT NULL DEFAULT '{}',
  is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  is_recommended BOOLEAN NOT NULL DEFAULT FALSE,
  recommended_at TIMESTAMPTZ,
  publish_at TIMESTAMPTZ,
  last_edited_at TIMESTAMPTZ,
  views INT NOT NULL DEFAULT 0,
  collects INT NOT NULL DEFAULT 0,
  short_id TEXT UNIQUE,
  series_id TEXT,
  series_title TEXT,
  series_order INT,
  min_level INT NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_posts_status_created_at ON public.posts (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_author_id ON public.posts (author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_series_id ON public.posts (series_id);
CREATE INDEX IF NOT EXISTS idx_posts_short_id ON public.posts (short_id);

CREATE TABLE IF NOT EXISTS public.series (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  cover_image TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ongoing' CHECK (status IN ('ongoing', 'completed', 'hiatus')),
  has_r18_content BOOLEAN NOT NULL DEFAULT FALSE,
  posts_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_series_author_id ON public.series (author_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.follows (
  id TEXT PRIMARY KEY,
  follower_id TEXT NOT NULL,
  follower_name TEXT DEFAULT '',
  follower_avatar TEXT DEFAULT '',
  following_id TEXT NOT NULL,
  following_name TEXT DEFAULT '',
  following_avatar TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (follower_id, following_id)
);

CREATE INDEX IF NOT EXISTS idx_follows_follower_id ON public.follows (follower_id);
CREATE INDEX IF NOT EXISTS idx_follows_following_id ON public.follows (following_id);

CREATE TABLE IF NOT EXISTS public.notifications (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  recipient_id TEXT NOT NULL,
  sender_id TEXT NOT NULL DEFAULT '',
  sender_name TEXT DEFAULT '',
  sender_avatar TEXT DEFAULT '',
  type TEXT NOT NULL DEFAULT 'system',
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  post_id TEXT,
  post_title TEXT,
  read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created ON public.notifications (recipient_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.bookmarks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  post_title TEXT NOT NULL DEFAULT '',
  author_name TEXT DEFAULT '',
  post_author TEXT DEFAULT '',
  cover_image TEXT DEFAULT '',
  post_cover TEXT DEFAULT '',
  state TEXT NOT NULL DEFAULT 'want' CHECK (state IN ('want', 'reading', 'read')),
  status TEXT DEFAULT 'want',
  is_r18 BOOLEAN NOT NULL DEFAULT FALSE,
  progress NUMERIC NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bookmarks_user_updated ON public.bookmarks (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  post_title TEXT NOT NULL DEFAULT '',
  author_name TEXT DEFAULT '',
  cover_image TEXT DEFAULT '',
  is_r18 BOOLEAN NOT NULL DEFAULT FALSE,
  progress NUMERIC NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_history_user_updated ON public.history (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.reports (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  post_id TEXT NOT NULL,
  post_title TEXT NOT NULL DEFAULT '',
  reporter_id TEXT NOT NULL,
  reporter_name TEXT DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  details TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'invalid')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reports_created ON public.reports (created_at DESC);

CREATE TABLE IF NOT EXISTS public.author_applications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  email TEXT DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  sample_content TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reject_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_author_applications_user ON public.author_applications (user_id);

CREATE TABLE IF NOT EXISTS public.writing_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  username TEXT DEFAULT '',
  author_id TEXT NOT NULL,
  author_name TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, author_id)
);

CREATE INDEX IF NOT EXISTS idx_writing_subs_author ON public.writing_subscriptions (author_id);
CREATE INDEX IF NOT EXISTS idx_writing_subs_user ON public.writing_subscriptions (user_id);

CREATE TABLE IF NOT EXISTS public.comments (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  avatar TEXT DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  replies JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_comments_post_created ON public.comments (post_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.messages (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  sender_id TEXT NOT NULL,
  sender_name TEXT DEFAULT '',
  sender_avatar TEXT DEFAULT '',
  recipient_id TEXT NOT NULL,
  recipient_name TEXT DEFAULT '',
  recipient_avatar TEXT DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read BOOLEAN NOT NULL DEFAULT FALSE,
  is_silent BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_messages_recipient_created ON public.messages (recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_sender_created ON public.messages (sender_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.announcements (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_announcements_active_created ON public.announcements (active, created_at DESC);

CREATE TABLE IF NOT EXISTS public.short_reviews (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  avatar TEXT DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_short_reviews_post ON public.short_reviews (post_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.questions (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  avatar TEXT DEFAULT '',
  question TEXT NOT NULL DEFAULT '',
  answer TEXT,
  answered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_questions_post ON public.questions (post_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.story_bounties (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  avatar TEXT DEFAULT '',
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  reward_amount INT NOT NULL DEFAULT 50,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'claimed', 'fulfilled', 'closed')),
  claims JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_story_bounties_created ON public.story_bounties (created_at DESC);

CREATE TABLE IF NOT EXISTS public.cp_polls (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  candidates JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.cp_candidates (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  title TEXT NOT NULL,
  sub_title TEXT DEFAULT '',
  quote TEXT DEFAULT '',
  votes_count INT NOT NULL DEFAULT 0,
  tags TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.cp_voter_logs (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL,
  poll_id TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL,
  username TEXT DEFAULT '',
  voted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cp_voter_logs_poll_user ON public.cp_voter_logs (poll_id, user_id);

CREATE TABLE IF NOT EXISTS public.user_streaks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  username TEXT DEFAULT '',
  streak_count INT NOT NULL DEFAULT 0,
  last_checked_in TEXT DEFAULT '',
  history TEXT[] NOT NULL DEFAULT '{}',
  badges TEXT[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.booklists (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  user_avatar TEXT DEFAULT '',
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  post_ids TEXT[] NOT NULL DEFAULT '{}',
  posts_info JSONB NOT NULL DEFAULT '[]'::jsonb,
  likes INT NOT NULL DEFAULT 0,
  likers TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_booklists_created ON public.booklists (created_at DESC);

CREATE TABLE IF NOT EXISTS public.campaign_events (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  type TEXT NOT NULL DEFAULT 'reading_challenge',
  rules TEXT DEFAULT '',
  start_date TEXT DEFAULT '',
  end_date TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  participant_count INT NOT NULL DEFAULT 0,
  participants TEXT[] NOT NULL DEFAULT '{}',
  rewards TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reading_time_stats (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  total_minutes INT NOT NULL DEFAULT 0,
  monthly_minutes INT NOT NULL DEFAULT 0,
  weekly_minutes INT NOT NULL DEFAULT 0,
  last_read_date TEXT DEFAULT '',
  history JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS public.user_night_owl_counts (
  user_id TEXT PRIMARY KEY,
  count INT NOT NULL DEFAULT 0
);

-- ----------------------------------------------------------------------------
-- 2. Lightweight Realtime (ONLY notifications & messages)
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'messages'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
    END IF;
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 3. Security Helper Functions & User Privilege Guard
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_bootstrap_owner_email()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', ''))) IN (
    'zhoyilee@gmail.com',
    'junyit.luee11@gmail.com',
    'omnige.noreply@gmail.com'
  );
$$;

CREATE OR REPLACE FUNCTION public.current_profile_id()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT u.id FROM public.users u WHERE u.auth_id = auth.uid() LIMIT 1),
    auth.uid()::text
  );
$$;

CREATE OR REPLACE FUNCTION public.is_owner()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    public.is_bootstrap_owner_email()
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.auth_id = auth.uid() AND u.role = 'owner'
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.is_author_or_owner()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    public.is_bootstrap_owner_email()
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.auth_id = auth.uid() AND u.role IN ('author', 'owner')
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.is_not_muted()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.auth_id = auth.uid() AND (u.is_muted = TRUE OR u.status = 'frozen')
  );
$$;

-- Prevent non-owners from elevating role/level/status/is_muted directly on users table
CREATE OR REPLACE FUNCTION public.guard_user_privileged_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_owner() THEN
    NEW.role := OLD.role;
    NEW.level := OLD.level;
    NEW.status := OLD.status;
    NEW.is_muted := OLD.is_muted;
    NEW.auth_id := OLD.auth_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_user_privileged_columns ON public.users;
CREATE TRIGGER trg_guard_user_privileged_columns
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_user_privileged_columns();

-- Auto-claim legacy Firebase profile by verified email or create new profile
CREATE OR REPLACE FUNCTION public.claim_or_create_user_profile()
RETURNS public.users
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_auth_uid UUID := auth.uid();
  v_email TEXT;
  v_meta JSONB;
  v_display_name TEXT;
  v_avatar TEXT;
  v_is_bootstrap BOOLEAN;
  v_row public.users;
  v_legacy_row public.users;
BEGIN
  IF v_auth_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT
    LOWER(TRIM(COALESCE(au.email, auth.jwt() ->> 'email', ''))),
    COALESCE(au.raw_user_meta_data, '{}'::jsonb)
  INTO v_email, v_meta
  FROM auth.users au
  WHERE au.id = v_auth_uid;

  v_email := COALESCE(v_email, '');
  v_is_bootstrap := v_email IN (
    'zhoyilee@gmail.com',
    'junyit.luee11@gmail.com',
    'omnige.noreply@gmail.com'
  );

  v_display_name := NULLIF(TRIM(COALESCE(
    v_meta ->> 'full_name',
    v_meta ->> 'name',
    ''
  )), '');
  v_avatar := NULLIF(TRIM(COALESCE(
    v_meta ->> 'avatar_url',
    v_meta ->> 'picture',
    ''
  )), '');

  -- 1. Existing row already bound to auth_id
  SELECT * INTO v_row FROM public.users WHERE auth_id = v_auth_uid LIMIT 1;

  -- 1b. If the bound row is an empty UUID placeholder created before legacy import,
  -- and an unclaimed migrated legacy row with the same verified email exists, claim the legacy row!
  IF v_row.id IS NOT NULL AND v_row.id = v_auth_uid::text AND v_email <> '' THEN
    SELECT * INTO v_legacy_row
    FROM public.users
    WHERE LOWER(TRIM(COALESCE(email, ''))) = v_email
      AND id <> v_auth_uid::text
      AND auth_id IS NULL
    ORDER BY created_at ASC
    LIMIT 1;

    IF v_legacy_row.id IS NOT NULL THEN
      DELETE FROM public.users WHERE id = v_row.id;

      UPDATE public.users
      SET
        auth_id = v_auth_uid,
        role = CASE WHEN v_is_bootstrap THEN 'owner' ELSE role END,
        avatar = CASE WHEN COALESCE(avatar, '') = '' AND v_avatar IS NOT NULL THEN v_avatar ELSE avatar END
      WHERE id = v_legacy_row.id
      RETURNING * INTO v_row;
      RETURN v_row;
    END IF;
  END IF;

  -- 2. Otherwise try claiming a migrated row by verified email
  IF v_row.id IS NULL AND v_email <> '' THEN
    SELECT * INTO v_row
    FROM public.users
    WHERE LOWER(TRIM(COALESCE(email, ''))) = v_email
      AND (auth_id IS NULL OR auth_id = v_auth_uid)
    ORDER BY (id <> v_auth_uid::text) DESC, created_at ASC
    LIMIT 1;

    IF v_row.id IS NOT NULL THEN
      UPDATE public.users
      SET
        auth_id = v_auth_uid,
        role = CASE WHEN v_is_bootstrap THEN 'owner' ELSE role END,
        avatar = CASE WHEN COALESCE(avatar, '') = '' AND v_avatar IS NOT NULL THEN v_avatar ELSE avatar END
      WHERE id = v_row.id
      RETURNING * INTO v_row;
      RETURN v_row;
    END IF;
  END IF;

  -- 3. Already bound: ensure bootstrap owner & fallback avatar stay synced
  IF v_row.id IS NOT NULL THEN
    IF (v_is_bootstrap AND v_row.role <> 'owner')
       OR (COALESCE(v_row.avatar, '') = '' AND v_avatar IS NOT NULL)
       OR (COALESCE(v_row.email, '') = '' AND v_email <> '') THEN
      UPDATE public.users
      SET
        role = CASE WHEN v_is_bootstrap THEN 'owner' ELSE v_row.role END,
        email = CASE WHEN COALESCE(v_row.email, '') = '' AND v_email <> '' THEN v_email ELSE v_row.email END,
        avatar = CASE WHEN COALESCE(v_row.avatar, '') = '' AND v_avatar IS NOT NULL THEN v_avatar ELSE v_row.avatar END
      WHERE id = v_row.id
      RETURNING * INTO v_row;
    END IF;
    RETURN v_row;
  END IF;

  -- 4. Brand-new user
  INSERT INTO public.users (
    id,
    auth_id,
    email,
    username,
    avatar,
    role,
    created_at,
    onboarded,
    filter_r18,
    auto_blur_r18,
    status,
    level,
    badges,
    age_confirmed,
    is_muted
  )
  VALUES (
    v_auth_uid::text,
    v_auth_uid,
    v_email,
    COALESCE(v_display_name, '读者_' || SUBSTRING(v_auth_uid::text FROM 1 FOR 6)),
    COALESCE(v_avatar, 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80'),
    CASE WHEN v_is_bootstrap THEN 'owner' ELSE 'reader' END,
    NOW(),
    FALSE,
    TRUE,
    TRUE,
    'active',
    'normal',
    '{}',
    FALSE,
    FALSE
  )
  ON CONFLICT (id) DO UPDATE
    SET auth_id = EXCLUDED.auth_id,
        role = CASE WHEN v_is_bootstrap THEN 'owner' ELSE public.users.role END
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Atomic Server-Side RPCs (Counters, Likes, Replies, Votes, Reading Stats)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.increment_post_view(p_post_id TEXT)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_views INT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  UPDATE public.posts
  SET views = COALESCE(views, 0) + 1
  WHERE id = p_post_id
  RETURNING views INTO v_views;

  RETURN COALESCE(v_views, 0);
END;
$$;

CREATE OR REPLACE FUNCTION public.adjust_post_collects(p_post_id TEXT, p_delta INT)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_collects INT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  UPDATE public.posts
  SET collects = GREATEST(0, COALESCE(collects, 0) + COALESCE(p_delta, 0))
  WHERE id = p_post_id
  RETURNING collects INTO v_collects;

  RETURN COALESCE(v_collects, 0);
END;
$$;

CREATE OR REPLACE FUNCTION public.toggle_post_like(p_post_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_profile_id();
  v_likers TEXT[];
  v_liked BOOLEAN;
  v_likes INT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT COALESCE(likers, '{}') INTO v_likers FROM public.posts WHERE id = p_post_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Post not found';
  END IF;

  IF v_uid = ANY(v_likers) THEN
    v_likers := array_remove(v_likers, v_uid);
    v_liked := FALSE;
  ELSE
    v_likers := array_append(v_likers, v_uid);
    v_liked := TRUE;
  END IF;

  v_likes := COALESCE(array_length(v_likers, 1), 0);

  UPDATE public.posts
  SET likers = v_likers, likes = v_likes
  WHERE id = p_post_id;

  RETURN jsonb_build_object('liked', v_liked, 'likes', v_likes, 'likers', to_jsonb(v_likers));
END;
$$;

CREATE OR REPLACE FUNCTION public.toggle_booklist_like(p_booklist_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_profile_id();
  v_likers TEXT[];
  v_liked BOOLEAN;
  v_likes INT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT COALESCE(likers, '{}') INTO v_likers FROM public.booklists WHERE id = p_booklist_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booklist not found';
  END IF;

  IF v_uid = ANY(v_likers) THEN
    v_likers := array_remove(v_likers, v_uid);
    v_liked := FALSE;
  ELSE
    v_likers := array_append(v_likers, v_uid);
    v_liked := TRUE;
  END IF;

  v_likes := COALESCE(array_length(v_likers, 1), 0);

  UPDATE public.booklists
  SET likers = v_likers, likes = v_likes
  WHERE id = p_booklist_id;

  RETURN jsonb_build_object('liked', v_liked, 'likes', v_likes, 'likers', to_jsonb(v_likers));
END;
$$;

CREATE OR REPLACE FUNCTION public.append_comment_reply(p_comment_id TEXT, p_reply JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_profile_id();
  v_post_id TEXT;
  v_post_author TEXT;
  v_replies JSONB;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_not_muted() THEN
    RAISE EXCEPTION 'Authentication required and account must not be muted';
  END IF;

  SELECT c.post_id, COALESCE(c.replies, '[]'::jsonb)
  INTO v_post_id, v_replies
  FROM public.comments c
  WHERE c.id = p_comment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Comment not found';
  END IF;

  SELECT p.author_id INTO v_post_author FROM public.posts p WHERE p.id = v_post_id;
  IF NOT public.is_owner() AND v_post_author IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Only post author or site owner may add an official reply';
  END IF;

  v_replies := v_replies || jsonb_build_array(
    jsonb_build_object(
      'id', COALESCE(NULLIF(p_reply ->> 'id', ''), 'reply-' || EXTRACT(EPOCH FROM NOW())::bigint::text),
      'authorId', v_uid,
      'authorName', COALESCE(p_reply ->> 'authorName', '作者'),
      'content', COALESCE(p_reply ->> 'content', ''),
      'createdAt', COALESCE(NULLIF(p_reply ->> 'createdAt', ''), NOW()::text)
    )
  );

  UPDATE public.comments SET replies = v_replies WHERE id = p_comment_id;
  RETURN v_replies;
END;
$$;

CREATE OR REPLACE FUNCTION public.join_campaign_event(p_event_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_profile_id();
  v_participants TEXT[];
  v_count INT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT COALESCE(participants, '{}') INTO v_participants
  FROM public.campaign_events WHERE id = p_event_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found';
  END IF;

  IF NOT (v_uid = ANY(v_participants)) THEN
    v_participants := array_append(v_participants, v_uid);
  END IF;
  v_count := COALESCE(array_length(v_participants, 1), 0);

  UPDATE public.campaign_events
  SET participants = v_participants, participant_count = v_count
  WHERE id = p_event_id;

  RETURN jsonb_build_object('participants', to_jsonb(v_participants), 'participantCount', v_count);
END;
$$;

CREATE OR REPLACE FUNCTION public.cast_cp_vote(p_poll_id TEXT, p_candidate_id TEXT, p_username TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_profile_id();
  v_poll public.cp_polls;
  v_new_candidates JSONB := '[]'::jsonb;
  v_elem JSONB;
  v_voters JSONB;
  v_votes INT;
  v_already_voted BOOLEAN := FALSE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_poll FROM public.cp_polls WHERE id = p_poll_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Poll not found';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(COALESCE(v_poll.candidates, '[]'::jsonb))
  LOOP
    v_voters := COALESCE(v_elem -> 'voters', '[]'::jsonb);
    IF v_voters ? v_uid THEN
      v_already_voted := TRUE;
    END IF;
  END LOOP;

  IF v_already_voted THEN
    RAISE EXCEPTION 'Already voted in this poll';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(COALESCE(v_poll.candidates, '[]'::jsonb))
  LOOP
    IF v_elem ->> 'id' = p_candidate_id THEN
      v_voters := COALESCE(v_elem -> 'voters', '[]'::jsonb) || jsonb_build_array(v_uid);
      v_votes := COALESCE((v_elem ->> 'votesCount')::int, (v_elem ->> 'votes')::int, 0) + 1;
      v_elem := v_elem
        || jsonb_build_object('voters', v_voters, 'votesCount', v_votes, 'votes', v_votes);
    END IF;
    v_new_candidates := v_new_candidates || jsonb_build_array(v_elem);
  END LOOP;

  UPDATE public.cp_polls SET candidates = v_new_candidates WHERE id = p_poll_id;

  INSERT INTO public.cp_voter_logs (id, candidate_id, poll_id, user_id, username, voted_at)
  VALUES (p_poll_id || '_' || v_uid, p_candidate_id, p_poll_id, v_uid, COALESCE(p_username, ''), NOW())
  ON CONFLICT (id) DO NOTHING;

  RETURN v_new_candidates;
END;
$$;

CREATE OR REPLACE FUNCTION public.add_reading_minutes(p_minutes INT, p_date_str TEXT)
RETURNS public.reading_time_stats
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_profile_id();
  v_add INT := GREATEST(1, LEAST(COALESCE(p_minutes, 1), 120));
  v_row public.reading_time_stats;
  v_hist JSONB;
  v_prev_day INT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_row FROM public.reading_time_stats WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    v_hist := jsonb_build_object(p_date_str, v_add);
    INSERT INTO public.reading_time_stats (
      id, user_id, total_minutes, monthly_minutes, weekly_minutes, last_read_date, history
    ) VALUES (
      v_uid, v_uid, v_add, v_add, v_add, p_date_str, v_hist
    )
    RETURNING * INTO v_row;
    RETURN v_row;
  END IF;

  v_hist := COALESCE(v_row.history, '{}'::jsonb);
  v_prev_day := COALESCE((v_hist ->> p_date_str)::int, 0);
  v_hist := jsonb_set(v_hist, ARRAY[p_date_str], to_jsonb(v_prev_day + v_add), TRUE);

  UPDATE public.reading_time_stats
  SET
    total_minutes = COALESCE(total_minutes, 0) + v_add,
    monthly_minutes = COALESCE(monthly_minutes, 0) + v_add,
    weekly_minutes = COALESCE(weekly_minutes, 0) + v_add,
    last_read_date = p_date_str,
    history = v_hist
  WHERE id = v_uid
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.increment_night_owl_count()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_profile_id();
  v_count INT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  INSERT INTO public.user_night_owl_counts (user_id, count)
  VALUES (v_uid, 1)
  ON CONFLICT (user_id) DO UPDATE
    SET count = public.user_night_owl_counts.count + 1
  RETURNING count INTO v_count;

  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_notifications_read(p_notification_ids TEXT[] DEFAULT NULL)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_profile_id();
  v_updated INT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_notification_ids IS NULL OR array_length(p_notification_ids, 1) IS NULL THEN
    UPDATE public.notifications
    SET read = TRUE
    WHERE recipient_id = v_uid AND read = FALSE;
  ELSE
    UPDATE public.notifications
    SET read = TRUE
    WHERE recipient_id = v_uid AND id = ANY(p_notification_ids) AND read = FALSE;
  END IF;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_messages_read(p_sender_id TEXT)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_profile_id();
  v_updated INT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  UPDATE public.messages
  SET read = TRUE
  WHERE recipient_id = v_uid AND sender_id = p_sender_id AND read = FALSE;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Enable Row Level Security & Policies across ALL 24 tables
-- ----------------------------------------------------------------------------

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.series ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.author_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.writing_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.short_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.story_bounties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cp_polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cp_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cp_voter_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_streaks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booklists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reading_time_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_night_owl_counts ENABLE ROW LEVEL SECURITY;

-- users
DROP POLICY IF EXISTS users_select ON public.users;
CREATE POLICY users_select ON public.users FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS users_insert ON public.users;
CREATE POLICY users_insert ON public.users FOR INSERT TO authenticated
  WITH CHECK (auth_id = auth.uid() AND (role = 'reader' OR public.is_bootstrap_owner_email()));
DROP POLICY IF EXISTS users_update ON public.users;
CREATE POLICY users_update ON public.users FOR UPDATE TO authenticated
  USING (auth_id = auth.uid() OR id = public.current_profile_id() OR public.is_owner())
  WITH CHECK (auth_id = auth.uid() OR id = public.current_profile_id() OR public.is_owner());
DROP POLICY IF EXISTS users_delete ON public.users;
CREATE POLICY users_delete ON public.users FOR DELETE TO authenticated USING (public.is_owner());

-- posts
DROP POLICY IF EXISTS posts_select ON public.posts;
CREATE POLICY posts_select ON public.posts FOR SELECT TO authenticated
  USING (status = 'published' OR author_id = public.current_profile_id() OR public.is_owner());
DROP POLICY IF EXISTS posts_insert ON public.posts;
CREATE POLICY posts_insert ON public.posts FOR INSERT TO authenticated
  WITH CHECK (public.is_author_or_owner() AND author_id = public.current_profile_id() AND public.is_not_muted());
DROP POLICY IF EXISTS posts_update ON public.posts;
CREATE POLICY posts_update ON public.posts FOR UPDATE TO authenticated
  USING ((author_id = public.current_profile_id() AND public.is_not_muted()) OR public.is_owner())
  WITH CHECK ((author_id = public.current_profile_id() AND public.is_not_muted()) OR public.is_owner());
DROP POLICY IF EXISTS posts_delete ON public.posts;
CREATE POLICY posts_delete ON public.posts FOR DELETE TO authenticated
  USING (author_id = public.current_profile_id() OR public.is_owner());

-- series
DROP POLICY IF EXISTS series_select ON public.series;
CREATE POLICY series_select ON public.series FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS series_insert ON public.series;
CREATE POLICY series_insert ON public.series FOR INSERT TO authenticated
  WITH CHECK ((public.is_author_or_owner() AND author_id = public.current_profile_id()) OR public.is_owner());
DROP POLICY IF EXISTS series_update ON public.series;
CREATE POLICY series_update ON public.series FOR UPDATE TO authenticated
  USING (author_id = public.current_profile_id() OR public.is_owner())
  WITH CHECK (author_id = public.current_profile_id() OR public.is_owner());
DROP POLICY IF EXISTS series_delete ON public.series;
CREATE POLICY series_delete ON public.series FOR DELETE TO authenticated
  USING (author_id = public.current_profile_id() OR public.is_owner());

-- follows
DROP POLICY IF EXISTS follows_select ON public.follows;
CREATE POLICY follows_select ON public.follows FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS follows_insert ON public.follows;
CREATE POLICY follows_insert ON public.follows FOR INSERT TO authenticated
  WITH CHECK (follower_id = public.current_profile_id());
DROP POLICY IF EXISTS follows_delete ON public.follows;
CREATE POLICY follows_delete ON public.follows FOR DELETE TO authenticated
  USING (follower_id = public.current_profile_id() OR public.is_owner());

-- notifications
DROP POLICY IF EXISTS notifications_select ON public.notifications;
CREATE POLICY notifications_select ON public.notifications FOR SELECT TO authenticated
  USING (recipient_id = public.current_profile_id() OR public.is_owner());
DROP POLICY IF EXISTS notifications_insert ON public.notifications;
CREATE POLICY notifications_insert ON public.notifications FOR INSERT TO authenticated
  WITH CHECK (sender_id = public.current_profile_id() OR sender_id = 'system' OR public.is_owner());
DROP POLICY IF EXISTS notifications_update ON public.notifications;
CREATE POLICY notifications_update ON public.notifications FOR UPDATE TO authenticated
  USING (recipient_id = public.current_profile_id() OR public.is_owner());
DROP POLICY IF EXISTS notifications_delete ON public.notifications;
CREATE POLICY notifications_delete ON public.notifications FOR DELETE TO authenticated
  USING (recipient_id = public.current_profile_id() OR public.is_owner());

-- bookmarks
DROP POLICY IF EXISTS bookmarks_all ON public.bookmarks;
CREATE POLICY bookmarks_all ON public.bookmarks FOR ALL TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner())
  WITH CHECK (user_id = public.current_profile_id() OR public.is_owner());

-- history
DROP POLICY IF EXISTS history_all ON public.history;
CREATE POLICY history_all ON public.history FOR ALL TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner())
  WITH CHECK (user_id = public.current_profile_id() OR public.is_owner());

-- reports
DROP POLICY IF EXISTS reports_select ON public.reports;
CREATE POLICY reports_select ON public.reports FOR SELECT TO authenticated
  USING (reporter_id = public.current_profile_id() OR public.is_owner());
DROP POLICY IF EXISTS reports_insert ON public.reports;
CREATE POLICY reports_insert ON public.reports FOR INSERT TO authenticated
  WITH CHECK (reporter_id = public.current_profile_id());
DROP POLICY IF EXISTS reports_update ON public.reports;
CREATE POLICY reports_update ON public.reports FOR UPDATE TO authenticated USING (public.is_owner());
DROP POLICY IF EXISTS reports_delete ON public.reports;
CREATE POLICY reports_delete ON public.reports FOR DELETE TO authenticated USING (public.is_owner());

-- author_applications
DROP POLICY IF EXISTS author_applications_select ON public.author_applications;
CREATE POLICY author_applications_select ON public.author_applications FOR SELECT TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner());
DROP POLICY IF EXISTS author_applications_insert ON public.author_applications;
CREATE POLICY author_applications_insert ON public.author_applications FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_profile_id() AND status = 'pending');
DROP POLICY IF EXISTS author_applications_update ON public.author_applications;
CREATE POLICY author_applications_update ON public.author_applications FOR UPDATE TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner())
  WITH CHECK ((user_id = public.current_profile_id() AND status = 'pending') OR public.is_owner());
DROP POLICY IF EXISTS author_applications_delete ON public.author_applications;
CREATE POLICY author_applications_delete ON public.author_applications FOR DELETE TO authenticated
  USING (public.is_owner());

-- writing_subscriptions
DROP POLICY IF EXISTS writing_subs_select ON public.writing_subscriptions;
CREATE POLICY writing_subs_select ON public.writing_subscriptions FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS writing_subs_insert ON public.writing_subscriptions;
CREATE POLICY writing_subs_insert ON public.writing_subscriptions FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_profile_id());
DROP POLICY IF EXISTS writing_subs_delete ON public.writing_subscriptions;
CREATE POLICY writing_subs_delete ON public.writing_subscriptions FOR DELETE TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner());

-- comments
DROP POLICY IF EXISTS comments_select ON public.comments;
CREATE POLICY comments_select ON public.comments FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS comments_insert ON public.comments;
CREATE POLICY comments_insert ON public.comments FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_profile_id() AND public.is_not_muted());
DROP POLICY IF EXISTS comments_update ON public.comments;
CREATE POLICY comments_update ON public.comments FOR UPDATE TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner());
DROP POLICY IF EXISTS comments_delete ON public.comments;
CREATE POLICY comments_delete ON public.comments FOR DELETE TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner());

-- messages
DROP POLICY IF EXISTS messages_select ON public.messages;
CREATE POLICY messages_select ON public.messages FOR SELECT TO authenticated
  USING (sender_id = public.current_profile_id() OR recipient_id = public.current_profile_id());
DROP POLICY IF EXISTS messages_insert ON public.messages;
CREATE POLICY messages_insert ON public.messages FOR INSERT TO authenticated
  WITH CHECK (sender_id = public.current_profile_id() AND public.is_not_muted());
DROP POLICY IF EXISTS messages_update ON public.messages;
CREATE POLICY messages_update ON public.messages FOR UPDATE TO authenticated
  USING (recipient_id = public.current_profile_id() OR sender_id = public.current_profile_id());
DROP POLICY IF EXISTS messages_delete ON public.messages;
CREATE POLICY messages_delete ON public.messages FOR DELETE TO authenticated
  USING (sender_id = public.current_profile_id() OR public.is_owner());

-- announcements
DROP POLICY IF EXISTS announcements_select ON public.announcements;
CREATE POLICY announcements_select ON public.announcements FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS announcements_write ON public.announcements;
CREATE POLICY announcements_write ON public.announcements FOR ALL TO authenticated
  USING (public.is_owner()) WITH CHECK (public.is_owner());

-- short_reviews
DROP POLICY IF EXISTS short_reviews_select ON public.short_reviews;
CREATE POLICY short_reviews_select ON public.short_reviews FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS short_reviews_insert ON public.short_reviews;
CREATE POLICY short_reviews_insert ON public.short_reviews FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_profile_id() AND public.is_not_muted());
DROP POLICY IF EXISTS short_reviews_update ON public.short_reviews;
CREATE POLICY short_reviews_update ON public.short_reviews FOR UPDATE TO authenticated
  USING (
    user_id = public.current_profile_id()
    OR public.is_owner()
    OR EXISTS (SELECT 1 FROM public.posts p WHERE p.id = post_id AND p.author_id = public.current_profile_id())
  );
DROP POLICY IF EXISTS short_reviews_delete ON public.short_reviews;
CREATE POLICY short_reviews_delete ON public.short_reviews FOR DELETE TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner());

-- questions
DROP POLICY IF EXISTS questions_select ON public.questions;
CREATE POLICY questions_select ON public.questions FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS questions_insert ON public.questions;
CREATE POLICY questions_insert ON public.questions FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_profile_id() AND public.is_not_muted());
DROP POLICY IF EXISTS questions_update ON public.questions;
CREATE POLICY questions_update ON public.questions FOR UPDATE TO authenticated
  USING (
    user_id = public.current_profile_id()
    OR public.is_owner()
    OR EXISTS (SELECT 1 FROM public.posts p WHERE p.id = post_id AND p.author_id = public.current_profile_id())
  );
DROP POLICY IF EXISTS questions_delete ON public.questions;
CREATE POLICY questions_delete ON public.questions FOR DELETE TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner());

-- story_bounties
DROP POLICY IF EXISTS story_bounties_select ON public.story_bounties;
CREATE POLICY story_bounties_select ON public.story_bounties FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS story_bounties_insert ON public.story_bounties;
CREATE POLICY story_bounties_insert ON public.story_bounties FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_profile_id() AND public.is_not_muted());
DROP POLICY IF EXISTS story_bounties_update ON public.story_bounties;
CREATE POLICY story_bounties_update ON public.story_bounties FOR UPDATE TO authenticated
  USING (public.is_not_muted())
  WITH CHECK (public.is_not_muted());
DROP POLICY IF EXISTS story_bounties_delete ON public.story_bounties;
CREATE POLICY story_bounties_delete ON public.story_bounties FOR DELETE TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner());

-- cp_polls
DROP POLICY IF EXISTS cp_polls_select ON public.cp_polls;
CREATE POLICY cp_polls_select ON public.cp_polls FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS cp_polls_write ON public.cp_polls;
CREATE POLICY cp_polls_write ON public.cp_polls FOR ALL TO authenticated
  USING (public.is_owner()) WITH CHECK (public.is_owner());

-- cp_candidates
DROP POLICY IF EXISTS cp_candidates_select ON public.cp_candidates;
CREATE POLICY cp_candidates_select ON public.cp_candidates FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS cp_candidates_write ON public.cp_candidates;
CREATE POLICY cp_candidates_write ON public.cp_candidates FOR ALL TO authenticated
  USING (public.is_owner()) WITH CHECK (public.is_owner());

-- cp_voter_logs
DROP POLICY IF EXISTS cp_voter_logs_select ON public.cp_voter_logs;
CREATE POLICY cp_voter_logs_select ON public.cp_voter_logs FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS cp_voter_logs_insert ON public.cp_voter_logs;
CREATE POLICY cp_voter_logs_insert ON public.cp_voter_logs FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_profile_id());

-- user_streaks
DROP POLICY IF EXISTS user_streaks_select ON public.user_streaks;
CREATE POLICY user_streaks_select ON public.user_streaks FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS user_streaks_write ON public.user_streaks;
CREATE POLICY user_streaks_write ON public.user_streaks FOR ALL TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner())
  WITH CHECK (user_id = public.current_profile_id() OR public.is_owner());

-- booklists
DROP POLICY IF EXISTS booklists_select ON public.booklists;
CREATE POLICY booklists_select ON public.booklists FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS booklists_insert ON public.booklists;
CREATE POLICY booklists_insert ON public.booklists FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_profile_id() AND public.is_not_muted());
DROP POLICY IF EXISTS booklists_update ON public.booklists;
CREATE POLICY booklists_update ON public.booklists FOR UPDATE TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner());
DROP POLICY IF EXISTS booklists_delete ON public.booklists;
CREATE POLICY booklists_delete ON public.booklists FOR DELETE TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner());

-- campaign_events
DROP POLICY IF EXISTS campaign_events_select ON public.campaign_events;
CREATE POLICY campaign_events_select ON public.campaign_events FOR SELECT TO authenticated USING (TRUE);
DROP POLICY IF EXISTS campaign_events_write ON public.campaign_events;
CREATE POLICY campaign_events_write ON public.campaign_events FOR ALL TO authenticated
  USING (public.is_owner()) WITH CHECK (public.is_owner());

-- reading_time_stats
DROP POLICY IF EXISTS reading_time_stats_all ON public.reading_time_stats;
CREATE POLICY reading_time_stats_all ON public.reading_time_stats FOR ALL TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner())
  WITH CHECK (user_id = public.current_profile_id() OR public.is_owner());

-- user_night_owl_counts
DROP POLICY IF EXISTS user_night_owl_counts_all ON public.user_night_owl_counts;
CREATE POLICY user_night_owl_counts_all ON public.user_night_owl_counts FOR ALL TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_owner())
  WITH CHECK (user_id = public.current_profile_id() OR public.is_owner());
