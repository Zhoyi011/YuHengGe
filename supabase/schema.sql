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
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'frozen', 'banned', 'deactivated')),
  is_deactivated BOOLEAN NOT NULL DEFAULT FALSE,
  deactivated_at TIMESTAMPTZ,
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  was_banned BOOLEAN NOT NULL DEFAULT FALSE,
  ban_reason TEXT DEFAULT '',
  banned_until TIMESTAMPTZ,
  level TEXT NOT NULL DEFAULT 'normal' CHECK (level IN ('normal', 'signed', 'vip')),
  author_tag TEXT NOT NULL DEFAULT 'all_ages' CHECK (author_tag IN ('all_ages', 'r18')),
  author_note_theme TEXT NOT NULL DEFAULT 'warm_paper',
  author_schedule TEXT DEFAULT '',
  update_plan TEXT DEFAULT '',
  last_punch_in TEXT,
  punch_in_streak INT NOT NULL DEFAULT 0,
  last_check_in_date TEXT,
  streak_days INT NOT NULL DEFAULT 0,
  badges TEXT[] NOT NULL DEFAULT '{}',
  age_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  is_muted BOOLEAN NOT NULL DEFAULT FALSE
);

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS is_banned BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS was_banned BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS ban_reason TEXT DEFAULT '';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS is_deactivated BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS author_tag TEXT NOT NULL DEFAULT 'all_ages';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS author_note_theme TEXT NOT NULL DEFAULT 'warm_paper';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS author_schedule TEXT DEFAULT '';
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE public.users ADD CONSTRAINT users_status_check CHECK (status IN ('active', 'frozen', 'banned', 'deactivated'));
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_author_tag_check;
ALTER TABLE public.users ADD CONSTRAINT users_author_tag_check CHECK (author_tag IN ('all_ages', 'r18'));

UPDATE public.users
SET was_banned = TRUE
WHERE was_banned = FALSE
  AND (
    is_banned = TRUE
    OR status IN ('frozen', 'banned')
    OR NULLIF(TRIM(COALESCE(ban_reason, '')), '') IS NOT NULL
  );

CREATE INDEX IF NOT EXISTS idx_users_auth_id ON public.users (auth_id);
CREATE INDEX IF NOT EXISTS idx_users_lower_email ON public.users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_lower_trim_username ON public.users (LOWER(TRIM(username)));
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
  target_type TEXT NOT NULL DEFAULT 'post' CHECK (target_type IN ('post', 'user')),
  post_id TEXT NOT NULL DEFAULT '',
  post_title TEXT NOT NULL DEFAULT '',
  target_user_id TEXT DEFAULT '',
  target_username TEXT DEFAULT '',
  target_user_avatar TEXT DEFAULT '',
  target_user_role TEXT DEFAULT 'reader',
  report_category TEXT NOT NULL DEFAULT 'normal' CHECK (report_category IN ('normal', 'secondary_ban_evasion')),
  evidence_urls TEXT[] NOT NULL DEFAULT '{}',
  auto_handled BOOLEAN NOT NULL DEFAULT FALSE,
  matched_banned_user_id TEXT DEFAULT '',
  matched_banned_username TEXT DEFAULT '',
  admin_note TEXT DEFAULT '',
  handled_at TIMESTAMPTZ,
  reporter_id TEXT NOT NULL,
  reporter_name TEXT DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  details TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'invalid')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.reports ALTER COLUMN post_id SET DEFAULT '';
ALTER TABLE public.reports ALTER COLUMN post_title SET DEFAULT '';
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS target_type TEXT NOT NULL DEFAULT 'post';
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS target_user_id TEXT DEFAULT '';
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS target_username TEXT DEFAULT '';
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS target_user_avatar TEXT DEFAULT '';
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS target_user_role TEXT DEFAULT 'reader';
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS report_category TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS evidence_urls TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS auto_handled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS matched_banned_user_id TEXT DEFAULT '';
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS matched_banned_username TEXT DEFAULT '';
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS admin_note TEXT DEFAULT '';
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS handled_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_reports_created ON public.reports (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_target_user ON public.reports (target_user_id, created_at DESC);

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
    WHERE (
      u.auth_id = auth.uid()
      OR u.id = auth.uid()::text
      OR (
        NULLIF(LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', ''))), '') IS NOT NULL
        AND LOWER(TRIM(COALESCE(u.email, ''))) = LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')))
      )
    )
    AND (
      u.is_muted = TRUE
      OR (
        (u.is_banned = TRUE OR u.status IN ('frozen', 'banned'))
        AND (u.banned_until IS NULL OR u.banned_until > NOW())
      )
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.is_minor_birthday_text(p_birthday TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean TEXT := TRIM(COALESCE(p_birthday, ''));
  v_birth DATE;
BEGIN
  IF v_clean !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RETURN FALSE;
  END IF;
  BEGIN
    v_birth := TO_DATE(v_clean, 'YYYY-MM-DD');
  EXCEPTION WHEN OTHERS THEN
    RETURN FALSE;
  END;
  IF TO_CHAR(v_birth, 'YYYY-MM-DD') <> v_clean THEN
    RETURN FALSE;
  END IF;
  RETURN v_birth > (CURRENT_DATE - INTERVAL '18 years');
END;
$$;

-- Prevent non-owners from elevating privileged columns or bypassing minor R18 compliance locks
CREATE OR REPLACE FUNCTION public.guard_user_privileged_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trusted_system BOOLEAN := COALESCE(current_setting('yuhengge.trusted_auto_ban', true), '') = 'allow';
  v_trusted_deactivate BOOLEAN := COALESCE(current_setting('yuhengge.trusted_deactivate', true), '') = 'allow';
BEGIN
  IF v_trusted_deactivate THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NOT NULL AND NOT public.is_owner() AND NOT v_trusted_system THEN
    NEW.role := OLD.role;
    NEW.level := OLD.level;
    NEW.status := OLD.status;
    NEW.is_deactivated := OLD.is_deactivated;
    NEW.deactivated_at := OLD.deactivated_at;
    NEW.is_banned := OLD.is_banned;
    NEW.was_banned := OLD.was_banned;
    NEW.ban_reason := OLD.ban_reason;
    NEW.banned_until := OLD.banned_until;
    NEW.is_muted := OLD.is_muted;
    NEW.auth_id := OLD.auth_id;

    -- Lock birthday once user is verified minor (<18) so minors cannot raise birth year to bypass R18 lock
    IF public.is_minor_birthday_text(OLD.birthday) THEN
      NEW.birthday := OLD.birthday;
    END IF;
  ELSE
    IF NEW.status IN ('frozen', 'banned') AND OLD.status NOT IN ('frozen', 'banned') THEN
      NEW.is_banned := TRUE;
      NEW.was_banned := TRUE;
    ELSIF NEW.status = 'active' AND OLD.status IN ('frozen', 'banned') AND NEW.is_banned IS NOT DISTINCT FROM OLD.is_banned THEN
      NEW.is_banned := FALSE;
      NEW.ban_reason := '';
      NEW.banned_until := NULL;
    ELSIF NEW.is_banned = TRUE AND COALESCE(OLD.is_banned, FALSE) = FALSE AND NEW.status = 'active' THEN
      NEW.status := 'banned';
      NEW.was_banned := TRUE;
    ELSIF NEW.is_banned = FALSE AND OLD.is_banned = TRUE AND NEW.status IN ('frozen', 'banned') THEN
      NEW.status := 'active';
      NEW.ban_reason := '';
      NEW.banned_until := NULL;
    END IF;

    IF NEW.is_banned = TRUE OR NEW.status IN ('frozen', 'banned') THEN
      NEW.was_banned := TRUE;
    END IF;
  END IF;

  -- Force R18 protection locks for any user under 18
  IF public.is_minor_birthday_text(NEW.birthday) THEN
    NEW.filter_r18 := TRUE;
    NEW.auto_blur_r18 := TRUE;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_user_privileged_columns ON public.users;
CREATE TRIGGER trg_guard_user_privileged_columns
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_user_privileged_columns();

-- Pre-registration zero-PII email ban check (callable before signup by anon; ignores expired timed bans)
CREATE OR REPLACE FUNCTION public.check_email_ban_status(p_email TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH matched AS (
    SELECT
      TRUE AS is_banned,
      NULLIF(TRIM(COALESCE(u.ban_reason, '')), '') AS reason,
      u.banned_until
    FROM public.users u
    WHERE LOWER(TRIM(COALESCE(u.email, ''))) = LOWER(TRIM(COALESCE(p_email, '')))
      AND (u.is_banned = TRUE OR u.status IN ('frozen', 'banned'))
      AND (u.banned_until IS NULL OR u.banned_until > NOW())
    ORDER BY (u.banned_until IS NULL) DESC, u.banned_until DESC, u.created_at ASC
    LIMIT 1
  )
  SELECT COALESCE(
    (
      SELECT jsonb_build_object(
        'is_banned', TRUE,
        'reason', matched.reason,
        'banned_until', matched.banned_until
      )
      FROM matched
    ),
    jsonb_build_object('is_banned', FALSE, 'reason', NULL, 'banned_until', NULL)
  );
$$;

GRANT EXECUTE ON FUNCTION public.check_email_ban_status(TEXT) TO anon, authenticated;

-- Zero-PII availability & ban check before changing bound email (authenticated only)
CREATE OR REPLACE FUNCTION public.check_email_change_availability(p_email TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_email TEXT := LOWER(TRIM(COALESCE(p_email, '')));
  v_is_banned BOOLEAN := FALSE;
  v_reason TEXT;
  v_banned_until TIMESTAMPTZ;
  v_is_registered BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF v_email = '' THEN
    RETURN jsonb_build_object(
      'is_banned', FALSE,
      'reason', NULL,
      'banned_until', NULL,
      'is_registered', FALSE
    );
  END IF;

  SELECT
    TRUE,
    NULLIF(TRIM(COALESCE(u.ban_reason, '')), ''),
    u.banned_until
  INTO v_is_banned, v_reason, v_banned_until
  FROM public.users u
  WHERE LOWER(TRIM(COALESCE(u.email, ''))) = v_email
    AND (u.is_banned = TRUE OR u.status IN ('frozen', 'banned'))
    AND (u.banned_until IS NULL OR u.banned_until > NOW())
  ORDER BY (u.banned_until IS NULL) DESC, u.banned_until DESC, u.created_at ASC
  LIMIT 1;

  IF NOT COALESCE(v_is_banned, FALSE) THEN
    SELECT TRUE
    INTO v_is_registered
    FROM public.users u
    WHERE LOWER(TRIM(COALESCE(u.email, ''))) = v_email
      AND u.auth_id IS DISTINCT FROM v_uid
      AND u.id <> v_uid::text
    LIMIT 1;

    IF NOT COALESCE(v_is_registered, FALSE) THEN
      SELECT TRUE
      INTO v_is_registered
      FROM auth.users au
      WHERE LOWER(TRIM(COALESCE(au.email, ''))) = v_email
        AND au.id <> v_uid
      LIMIT 1;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'is_banned', COALESCE(v_is_banned, FALSE),
    'reason', v_reason,
    'banned_until', v_banned_until,
    'is_registered', COALESCE(v_is_registered, FALSE)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.check_email_change_availability(TEXT) TO authenticated;

-- Post-auth dual-dimension ban check (UID + normalized email; auto-unbans expired timed bans)
CREATE OR REPLACE FUNCTION public.check_account_ban_status()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_email TEXT;
  v_reason TEXT;
  v_banned_until TIMESTAMPTZ;
  v_banned BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('is_banned', FALSE, 'reason', NULL, 'banned_until', NULL);
  END IF;

  SELECT LOWER(TRIM(COALESCE(au.email, auth.jwt() ->> 'email', '')))
  INTO v_email
  FROM auth.users au
  WHERE au.id = v_uid;

  v_email := COALESCE(v_email, '');

  -- Automatically clear expired timed bans for this UID or normalized email
  PERFORM set_config('yuhengge.trusted_auto_ban', 'allow', true);
  UPDATE public.users u
  SET
    status = 'active',
    is_banned = FALSE,
    ban_reason = '',
    banned_until = NULL
  WHERE (
    u.auth_id = v_uid
    OR u.id = v_uid::text
    OR (v_email <> '' AND LOWER(TRIM(COALESCE(u.email, ''))) = v_email)
  )
  AND (u.is_banned = TRUE OR u.status IN ('frozen', 'banned'))
  AND u.banned_until IS NOT NULL
  AND u.banned_until <= NOW();
  PERFORM set_config('yuhengge.trusted_auto_ban', '', true);

  SELECT
    TRUE,
    NULLIF(TRIM(COALESCE(u.ban_reason, '')), ''),
    u.banned_until
  INTO v_banned, v_reason, v_banned_until
  FROM public.users u
  WHERE (
    u.auth_id = v_uid
    OR u.id = v_uid::text
    OR (v_email <> '' AND LOWER(TRIM(COALESCE(u.email, ''))) = v_email)
  )
  AND (u.is_banned = TRUE OR u.status IN ('frozen', 'banned'))
  AND (u.banned_until IS NULL OR u.banned_until > NOW())
  ORDER BY (u.banned_until IS NULL) DESC, (NULLIF(TRIM(COALESCE(u.ban_reason, '')), '') IS NOT NULL) DESC, u.created_at ASC
  LIMIT 1;

  RETURN jsonb_build_object(
    'is_banned', COALESCE(v_banned, FALSE),
    'reason', v_reason,
    'banned_until', v_banned_until
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.check_account_ban_status() TO authenticated;

-- Auto-claim legacy/existing profile by verified email (converging Google & Email/Password) or create new profile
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
    v_meta ->> 'username',
    v_meta ->> 'full_name',
    v_meta ->> 'name',
    ''
  )), '');
  v_avatar := NULLIF(TRIM(COALESCE(
    v_meta ->> 'avatar_url',
    v_meta ->> 'picture',
    ''
  )), '');

  -- 1. Existing active/non-deactivated row already bound to auth_id
  SELECT * INTO v_row
  FROM public.users
  WHERE auth_id = v_auth_uid
    AND COALESCE(is_deactivated, FALSE) = FALSE
    AND status <> 'deactivated'
  LIMIT 1;

  -- 1b. If the bound row is an empty UUID placeholder created before legacy import,
  -- and an existing authoritative row with the same verified email exists, converge onto it!
  IF v_row.id IS NOT NULL AND v_row.id = v_auth_uid::text AND v_email <> '' THEN
    SELECT * INTO v_legacy_row
    FROM public.users
    WHERE LOWER(TRIM(COALESCE(email, ''))) = v_email
      AND id <> v_auth_uid::text
      AND COALESCE(is_deactivated, FALSE) = FALSE
      AND status <> 'deactivated'
    ORDER BY
      (role = 'owner') DESC,
      (role = 'author') DESC,
      (auth_id IS NULL) DESC,
      created_at ASC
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

  -- 2. Otherwise converge onto an existing active row by normalized email (unclaimed OR prior auth_id)
  IF v_row.id IS NULL AND v_email <> '' THEN
    SELECT * INTO v_row
    FROM public.users
    WHERE LOWER(TRIM(COALESCE(email, ''))) = v_email
      AND COALESCE(is_deactivated, FALSE) = FALSE
      AND status <> 'deactivated'
    ORDER BY
      (role = 'owner') DESC,
      (role = 'author') DESC,
      (auth_id = v_auth_uid) DESC,
      (id <> v_auth_uid::text) DESC,
      created_at ASC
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

  -- 3. Already bound: ensure bootstrap owner, expired timed ban cleanup & fallback avatar stay synced
  IF v_row.id IS NOT NULL THEN
    IF (v_row.is_banned = TRUE OR v_row.status IN ('frozen', 'banned'))
       AND v_row.banned_until IS NOT NULL
       AND v_row.banned_until <= NOW() THEN
      PERFORM set_config('yuhengge.trusted_auto_ban', 'allow', true);
      UPDATE public.users
      SET
        status = 'active',
        is_banned = FALSE,
        ban_reason = '',
        banned_until = NULL
      WHERE id = v_row.id
      RETURNING * INTO v_row;
      PERFORM set_config('yuhengge.trusted_auto_ban', '', true);
    END IF;

    IF (v_is_bootstrap AND v_row.role <> 'owner')
       OR (COALESCE(v_row.avatar, '') = '' AND v_avatar IS NOT NULL)
       OR (v_email <> '' AND LOWER(TRIM(COALESCE(v_row.email, ''))) <> v_email) THEN
      UPDATE public.users
      SET
        role = CASE WHEN v_is_bootstrap THEN 'owner' ELSE v_row.role END,
        email = CASE WHEN v_email <> '' THEN v_email ELSE v_row.email END,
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
    is_banned,
    ban_reason,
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
    FALSE,
    '',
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

-- Submit public user report with atomic same-username banned account collision & automatic secondary ban
CREATE OR REPLACE FUNCTION public.submit_user_report(
  p_target_user_id TEXT,
  p_report_category TEXT DEFAULT 'normal',
  p_reason TEXT DEFAULT '',
  p_details TEXT DEFAULT '',
  p_evidence_urls TEXT[] DEFAULT '{}'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_auth_uid UUID := auth.uid();
  v_reporter_id TEXT := public.current_profile_id();
  v_reporter public.users;
  v_target public.users;
  v_category TEXT := LOWER(TRIM(COALESCE(p_report_category, 'normal')));
  v_reason TEXT := TRIM(COALESCE(p_reason, ''));
  v_details TEXT := TRIM(COALESCE(p_details, ''));
  v_raw_url TEXT;
  v_clean_urls TEXT[] := '{}';
  v_norm_username TEXT;
  v_target_is_owner BOOLEAN := FALSE;
  v_matched_banned public.users;
  v_inherited_until TIMESTAMPTZ := NULL;
  v_auto_ban_reason TEXT := '触发二次举报联动封禁（关联同名封禁账号）';
  v_report_id TEXT := gen_random_uuid()::text;
  v_reporter_banned BOOLEAN := FALSE;
  v_owner_row public.users;
BEGIN
  IF v_auth_uid IS NULL THEN
    RAISE EXCEPTION '请先登录后再提交举报';
  END IF;

  SELECT * INTO v_reporter FROM public.users WHERE id = v_reporter_id LIMIT 1;

  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE (
      u.auth_id = v_auth_uid
      OR u.id = v_reporter_id
      OR (
        NULLIF(LOWER(TRIM(COALESCE(v_reporter.email, ''))), '') IS NOT NULL
        AND LOWER(TRIM(COALESCE(u.email, ''))) = LOWER(TRIM(COALESCE(v_reporter.email, '')))
      )
    )
    AND (u.is_banned = TRUE OR u.status IN ('frozen', 'banned'))
    AND (u.banned_until IS NULL OR u.banned_until > NOW())
  ) INTO v_reporter_banned;

  IF v_reporter_banned THEN
    RAISE EXCEPTION '您的账号当前处于封禁状态，无法提交举报';
  END IF;

  SELECT * INTO v_target FROM public.users WHERE id = p_target_user_id LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION '未找到被举报用户档案';
  END IF;

  IF v_target.id = v_reporter_id THEN
    RAISE EXCEPTION '不能对自己的账号发起举报';
  END IF;

  IF v_category NOT IN ('normal', 'secondary_ban_evasion') THEN
    RAISE EXCEPTION '不支持的举报类型';
  END IF;

  FOREACH v_raw_url IN ARRAY COALESCE(p_evidence_urls, '{}')
  LOOP
    v_raw_url := TRIM(COALESCE(v_raw_url, ''));
    IF v_raw_url = '' THEN
      CONTINUE;
    END IF;
    IF v_raw_url ~* '^(blob:|javascript:|vbscript:)' THEN
      RAISE EXCEPTION '证据图片不支持本地临时链接或不安全协议，请重新上传截图';
    END IF;
    IF NOT (
      v_raw_url ~* '^https?://'
      OR v_raw_url ~* '^data:image/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+$'
    ) THEN
      RAISE EXCEPTION '证据图片地址格式无效，请重新上传截图';
    END IF;
    v_clean_urls := array_append(v_clean_urls, v_raw_url);
  END LOOP;

  IF v_category = 'secondary_ban_evasion' THEN
    IF v_details = '' THEN
      RAISE EXCEPTION '发起二次举报时请填写情况说明或原封禁账号线索';
    END IF;
    IF COALESCE(array_length(v_clean_urls, 1), 0) = 0 THEN
      RAISE EXCEPTION '发起二次举报时请至少上传一张截图作为关联证据';
    END IF;
    IF v_reason = '' THEN
      v_reason := '二次举报（已封禁人员开小号）';
    END IF;
  ELSE
    IF v_reason = '' THEN
      RAISE EXCEPTION '请选择或填写具体的举报原因';
    END IF;
  END IF;

  v_target_is_owner :=
    v_target.role = 'owner'
    OR LOWER(TRIM(COALESCE(v_target.email, ''))) IN (
      'zhoyilee@gmail.com',
      'junyit.luee11@gmail.com',
      'omnige.noreply@gmail.com'
    );

  v_norm_username := LOWER(TRIM(COALESCE(v_target.username, '')));

  -- Branch A collision search: look for another account with same normalized username that is currently or historically banned
  IF v_category = 'secondary_ban_evasion'
     AND COALESCE(array_length(v_clean_urls, 1), 0) > 0
     AND v_norm_username <> ''
     AND NOT v_target_is_owner THEN
    SELECT u.* INTO v_matched_banned
    FROM public.users u
    WHERE u.id <> v_target.id
      AND LOWER(TRIM(COALESCE(u.username, ''))) = v_norm_username
      AND (
        u.is_banned = TRUE
        OR u.status IN ('frozen', 'banned')
        OR COALESCE(u.was_banned, FALSE) = TRUE
        OR NULLIF(TRIM(COALESCE(u.ban_reason, '')), '') IS NOT NULL
      )
    ORDER BY
      ((u.is_banned = TRUE OR u.status IN ('frozen', 'banned')) AND u.banned_until IS NULL) DESC,
      ((u.is_banned = TRUE OR u.status IN ('frozen', 'banned')) AND u.banned_until IS NOT NULL AND u.banned_until > NOW()) DESC,
      u.banned_until DESC NULLS LAST,
      u.created_at ASC
    LIMIT 1;
  END IF;

  -- Branch A: Matched banned/historically-banned same-username account with screenshot evidence -> Auto-ban + Audit log
  IF v_matched_banned.id IS NOT NULL THEN
    IF (v_matched_banned.is_banned = TRUE OR v_matched_banned.status IN ('frozen', 'banned')) THEN
      IF v_matched_banned.banned_until IS NULL THEN
        v_inherited_until := NULL;
      ELSIF v_matched_banned.banned_until > NOW() THEN
        v_inherited_until := v_matched_banned.banned_until;
      ELSE
        v_inherited_until := NULL;
      END IF;
    ELSE
      v_inherited_until := NULL;
    END IF;

    PERFORM set_config('yuhengge.trusted_auto_ban', 'allow', true);
    UPDATE public.users
    SET
      status = 'banned',
      is_banned = TRUE,
      was_banned = TRUE,
      ban_reason = v_auto_ban_reason,
      banned_until = v_inherited_until
    WHERE id = v_target.id;
    PERFORM set_config('yuhengge.trusted_auto_ban', '', true);

    INSERT INTO public.reports (
      id,
      target_type,
      post_id,
      post_title,
      target_user_id,
      target_username,
      target_user_avatar,
      target_user_role,
      report_category,
      evidence_urls,
      auto_handled,
      matched_banned_user_id,
      matched_banned_username,
      admin_note,
      handled_at,
      reporter_id,
      reporter_name,
      reason,
      details,
      status,
      created_at
    ) VALUES (
      v_report_id,
      'user',
      '',
      '[二次举报自动封禁] ' || COALESCE(v_target.username, ''),
      v_target.id,
      COALESCE(v_target.username, ''),
      COALESCE(v_target.avatar, ''),
      COALESCE(v_target.role, 'reader'),
      'secondary_ban_evasion',
      v_clean_urls,
      TRUE,
      v_matched_banned.id,
      COALESCE(v_matched_banned.username, ''),
      '系统自动核验碰撞：目标昵称「' || v_target.username || '」关联历史/当前封禁账号（ID: ' || v_matched_banned.id || '），已自动执行二次联动封禁并记录证据。',
      NOW(),
      v_reporter_id,
      COALESCE(v_reporter.username, '匿名用户'),
      v_reason,
      v_details,
      'resolved',
      NOW()
    );

    FOR v_owner_row IN
      SELECT id FROM public.users WHERE role = 'owner' AND id <> v_reporter_id
    LOOP
      INSERT INTO public.notifications (
        id, recipient_id, sender_id, sender_name, sender_avatar, type, title, body, read, created_at
      ) VALUES (
        gen_random_uuid()::text,
        v_owner_row.id,
        'system',
        '风控审计系统',
        '',
        'system',
        '二次举报触发自动封禁通知',
        '用户「' || COALESCE(v_target.username, '') || '」被二次举报并命中同名封禁库记录，系统已自动联动封禁，可在管理后台「举报管理」查看证据截图。',
        FALSE,
        NOW()
      );
    END LOOP;

    RETURN jsonb_build_object(
      'auto_banned', TRUE,
      'report_id', v_report_id,
      'matched_banned_user_id', v_matched_banned.id,
      'matched_banned_username', COALESCE(v_matched_banned.username, ''),
      'banned_until', v_inherited_until,
      'ban_reason', v_auto_ban_reason,
      'message', '系统已核实其关联封禁记录并自动处理'
    );
  END IF;

  -- Branch B: No matching banned record or normal report -> Pending manual admin review
  INSERT INTO public.reports (
    id,
    target_type,
    post_id,
    post_title,
    target_user_id,
    target_username,
    target_user_avatar,
    target_user_role,
    report_category,
    evidence_urls,
    auto_handled,
    matched_banned_user_id,
    matched_banned_username,
    admin_note,
    reporter_id,
    reporter_name,
    reason,
    details,
    status,
    created_at
  ) VALUES (
    v_report_id,
    'user',
    '',
    '[用户举报] ' || COALESCE(v_target.username, ''),
    v_target.id,
    COALESCE(v_target.username, ''),
    COALESCE(v_target.avatar, ''),
    COALESCE(v_target.role, 'reader'),
    v_category,
    v_clean_urls,
    FALSE,
    '',
    '',
    '',
    v_reporter_id,
    COALESCE(v_reporter.username, '匿名用户'),
    v_reason,
    v_details,
    'pending',
    NOW()
  );

  FOR v_owner_row IN
    SELECT id FROM public.users WHERE role = 'owner' AND id <> v_reporter_id
  LOOP
    INSERT INTO public.notifications (
      id, recipient_id, sender_id, sender_name, sender_avatar, type, title, body, read, created_at
    ) VALUES (
      gen_random_uuid()::text,
      v_owner_row.id,
      'system',
      '举报审核提醒',
      '',
      'system',
      '收到新的用户举报待人工核查',
      '用户「' || COALESCE(v_target.username, '') || '」收到一条' ||
        CASE WHEN v_category = 'secondary_ban_evasion' THEN '二次举报（小号嫌疑）' ELSE '普通违规举报' END ||
        '，请前往管理后台「举报管理」核查处置。',
      FALSE,
      NOW()
    );
  END LOOP;

  RETURN jsonb_build_object(
    'auto_banned', FALSE,
    'report_id', v_report_id,
    'matched_banned_user_id', NULL,
    'matched_banned_username', NULL,
    'banned_until', NULL,
    'ban_reason', NULL,
    'message', '举报已提交至管理后台人工核查'
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_user_report(TEXT, TEXT, TEXT, TEXT, TEXT[]) TO authenticated;

-- Permanent self-service account deactivation / deletion with PII scrubbing and content cleanup
CREATE OR REPLACE FUNCTION public.deactivate_my_account()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_auth_uid UUID := auth.uid();
  v_uid TEXT := public.current_profile_id();
  v_user public.users;
  v_is_banned BOOLEAN := FALSE;
BEGIN
  IF v_auth_uid IS NULL THEN
    RAISE EXCEPTION '请先登录后再进行注销操作';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE id = v_uid OR auth_id = v_auth_uid
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION '未找到当前用户档案，可能已完成注销';
  END IF;

  v_uid := v_user.id;

  IF v_user.role = 'owner' THEN
    RAISE EXCEPTION '站长账号受系统保护，不可自助注销';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE (
      u.id = v_uid
      OR u.auth_id = v_auth_uid
      OR (
        NULLIF(LOWER(TRIM(COALESCE(v_user.email, ''))), '') IS NOT NULL
        AND LOWER(TRIM(COALESCE(u.email, ''))) = LOWER(TRIM(COALESCE(v_user.email, '')))
      )
    )
    AND (u.is_banned = TRUE OR u.status IN ('frozen', 'banned'))
    AND (u.banned_until IS NULL OR u.banned_until > NOW())
  ) INTO v_is_banned;

  IF v_is_banned THEN
    RAISE EXCEPTION '当前账号或关联邮箱处于封禁期内，禁止自助注销';
  END IF;

  -- Clean up user personal interactions, messages, bookmarks, authored content & series
  DELETE FROM public.bookmarks WHERE user_id = v_uid;
  DELETE FROM public.history WHERE user_id = v_uid;
  DELETE FROM public.follows WHERE follower_id = v_uid OR following_id = v_uid;
  DELETE FROM public.writing_subscriptions WHERE user_id = v_uid OR author_id = v_uid;
  DELETE FROM public.notifications WHERE recipient_id = v_uid OR sender_id = v_uid;
  DELETE FROM public.messages WHERE sender_id = v_uid OR recipient_id = v_uid;
  DELETE FROM public.user_streaks WHERE user_id = v_uid OR id = v_uid;
  DELETE FROM public.reading_time_stats WHERE user_id = v_uid OR id = v_uid;
  DELETE FROM public.user_night_owl_counts WHERE user_id = v_uid;
  DELETE FROM public.author_applications WHERE user_id = v_uid;
  DELETE FROM public.booklists WHERE user_id = v_uid;
  DELETE FROM public.cp_voter_logs WHERE user_id = v_uid;
  DELETE FROM public.short_reviews WHERE user_id = v_uid;
  DELETE FROM public.questions WHERE user_id = v_uid;
  DELETE FROM public.comments WHERE user_id = v_uid;
  DELETE FROM public.story_bounties WHERE user_id = v_uid;
  DELETE FROM public.posts WHERE author_id = v_uid;
  DELETE FROM public.series WHERE author_id = v_uid;

  -- Scrub PII & preserve tombstone record so historical references / public profile links show "已注销"
  PERFORM set_config('yuhengge.trusted_deactivate', 'allow', true);
  UPDATE public.users
  SET
    auth_id = NULL,
    email = '',
    username = '已注销用户',
    birthday = '',
    avatar = '',
    role = 'reader',
    onboarded = FALSE,
    filter_r18 = TRUE,
    auto_blur_r18 = TRUE,
    status = 'deactivated',
    is_deactivated = TRUE,
    deactivated_at = NOW(),
    author_tag = 'all_ages',
    author_note_theme = 'warm_paper',
    author_schedule = '',
    update_plan = '',
    badges = '{}',
    age_confirmed = FALSE
  WHERE id = v_uid;
  PERFORM set_config('yuhengge.trusted_deactivate', '', true);

  -- Delete underlying auth user so credentials cannot sign in again
  BEGIN
    DELETE FROM auth.users WHERE id = v_auth_uid;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object('success', TRUE, 'deactivated_user_id', v_uid);
END;
$$;

GRANT EXECUTE ON FUNCTION public.deactivate_my_account() TO authenticated;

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
