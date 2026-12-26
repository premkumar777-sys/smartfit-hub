-- ==============================================================================
-- Streaks counted on the server, and the XP leaderboard. Safe to run more than once.
-- ==============================================================================

-- One row for each day a signed-in user opened the app, in their own timezone.
CREATE TABLE IF NOT EXISTS public.active_days (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  PRIMARY KEY (user_id, day)
);
-- RLS on with no policies: users change this only through the functions below.
ALTER TABLE public.active_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.active_days FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.active_days TO service_role;

-- Fill in the past, once. Every streak people already have is kept, and days with
-- real activity are added, so a streak can only get longer.
DO $$
DECLARE
  v_table TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM public.active_days) THEN
    RETURN;
  END IF;

  INSERT INTO public.active_days (user_id, day)
  SELECT p.id, (p.updated_at AT TIME ZONE 'Asia/Kolkata')::date - g.n
  FROM public.profiles p
  CROSS JOIN LATERAL generate_series(0, LEAST(p.streak, 1000) - 1) AS g(n)
  WHERE p.streak > 0 AND p.updated_at IS NOT NULL
  ON CONFLICT DO NOTHING;

  FOREACH v_table IN ARRAY ARRAY['activity_logs', 'completed_workouts', 'progress_logs', 'workout_sessions'] LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL THEN
      EXECUTE format(
        'INSERT INTO public.active_days (user_id, day)
         SELECT DISTINCT t.user_id, (t.created_at AT TIME ZONE ''Asia/Kolkata'')::date
         FROM public.%I t JOIN auth.users u ON u.id = t.user_id
         WHERE t.created_at IS NOT NULL
         ON CONFLICT DO NOTHING', v_table);
    END IF;
  END LOOP;
END $$;

-- Counts today for the signed-in user and returns their streak. The website calls this
-- when it opens; calling it again on the same day changes nothing.
CREATE OR REPLACE FUNCTION public.record_active_day(p_timezone TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user UUID := auth.uid();
  v_tz TEXT := CASE WHEN public.is_valid_timezone(p_timezone) THEN p_timezone ELSE 'Asia/Kolkata' END;
  v_today DATE := (NOW() AT TIME ZONE v_tz)::date;
  v_new_day BOOLEAN;
  v_streak INTEGER;
  v_longest INTEGER;
  v_workout_days INTEGER;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in to record activity';
  END IF;

  INSERT INTO public.active_days (user_id, day) VALUES (v_user, v_today) ON CONFLICT DO NOTHING;
  v_new_day := FOUND;

  -- Days in a row share the same (day - position)
  WITH runs AS (
    SELECT COUNT(*)::integer AS length, MAX(day) AS last_day
    FROM (
      SELECT day, day - (ROW_NUMBER() OVER (ORDER BY day))::integer AS run
      FROM public.active_days WHERE user_id = v_user AND day <= v_today
    ) numbered
    GROUP BY run
  )
  SELECT MAX(length) FILTER (WHERE last_day = v_today), MAX(length) INTO v_streak, v_longest FROM runs;

  SELECT COUNT(DISTINCT (created_at AT TIME ZONE v_tz)::date) INTO v_workout_days
  FROM (
    SELECT created_at FROM public.completed_workouts WHERE user_id = v_user
    UNION ALL
    SELECT created_at FROM public.activity_logs WHERE user_id = v_user AND activity_type = 'workout'
  ) workouts
  WHERE (created_at AT TIME ZONE v_tz)::date >= date_trunc('week', v_today::timestamp)::date;

  UPDATE public.profiles SET streak = v_streak WHERE id = v_user AND streak IS DISTINCT FROM v_streak;

  RETURN jsonb_build_object(
    'streak', v_streak,
    'longest', v_longest,
    'new_day', v_new_day,
    'workout_days_this_week', v_workout_days
  );
END;
$$;

-- For "Reset all progress": starts the user's streak again from today.
CREATE OR REPLACE FUNCTION public.reset_active_days(p_timezone TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.active_days WHERE user_id = auth.uid();
  RETURN public.record_active_day(p_timezone);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_active_day(TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.reset_active_days(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_active_day(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reset_active_days(TEXT) TO authenticated;

-- The app saves its own totals. This trigger added 1 as well, so a workout, chat or
-- progress entry could be counted twice.
DO $$
BEGIN
  IF to_regclass('public.activity_logs') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS tr_update_profile_stats ON public.activity_logs;
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- The XP leaderboard the Gamification page reads. Usernames default to the first
-- part of the email address, so those are not shown.
-- ------------------------------------------------------------------------------
DROP VIEW IF EXISTS public.leaderboard;
CREATE VIEW public.leaderboard AS
  SELECT
    COALESCE(
      NULLIF(split_part(TRIM(p.full_name), ' ', 1), ''),
      CASE WHEN LOWER(p.username) <> LOWER(split_part(p.email, '@', 1)) AND p.username NOT LIKE '%@%' THEN p.username END,
      'Athlete'
    ) AS name,
    p.xp,
    p.level,
    -- A streak nobody continued yesterday or today is over
    CASE WHEN EXISTS (
      SELECT 1 FROM public.active_days a
      WHERE a.user_id = p.id AND a.day >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1
    ) THEN p.streak ELSE 0 END AS streak,
    p.avatar_emoji,
    p.id = auth.uid() AS is_me
  FROM public.profiles p
  WHERE p.xp > 0;

-- Simple views accept writes with the owner's rights, so allow reading only.
REVOKE ALL ON public.leaderboard FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.leaderboard TO authenticated;
