-- ==============================================================================
-- Private data access, tamper protection, rate limits and scheduled emails.
-- Safe to run more than once. Run after 20261224100000.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Event registrations hold emails, phones, ages and weights. Entrants see
--    their own row, admins see all, everyone else gets the event_leaderboard view.
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public read gym registrations" ON public.gym_event_registrations;
DROP POLICY IF EXISTS "Allow public select of registrations" ON public.gym_event_registrations;
DROP POLICY IF EXISTS "Users view own registration" ON public.gym_event_registrations;
CREATE POLICY "Users view own registration" ON public.gym_event_registrations
  FOR SELECT USING (auth.uid() = user_id OR public.is_admin());

CREATE OR REPLACE VIEW public.event_leaderboard AS
  SELECT
    id,
    full_name,
    department,
    challenge_type,
    score,
    is_winner,
    winner_rank,
    COALESCE(user_id = auth.uid(), false) AS is_me
  FROM public.gym_event_registrations;

-- Simple views accept writes, and run them as the view's owner without RLS.
-- Supabase grants every privilege on new views, so allow reading only.
REVOKE ALL ON public.event_leaderboard FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.event_leaderboard TO anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.leaderboard') IS NOT NULL THEN
    REVOKE ALL ON public.leaderboard FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON public.leaderboard TO anon, authenticated;
  END IF;
END $$;

-- Only admins and the service role decide scores and winners.
CREATE OR REPLACE FUNCTION public.protect_event_results()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.score := 0;
    NEW.is_winner := false;
    NEW.winner_rank := NULL;
  ELSIF (NEW.score, NEW.is_winner, NEW.winner_rank)
    IS DISTINCT FROM (OLD.score, OLD.is_winner, OLD.winner_rank) THEN
    RAISE EXCEPTION 'Only event admins can change scores and winners';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_event_results ON public.gym_event_registrations;
CREATE TRIGGER protect_event_results
  BEFORE INSERT OR UPDATE ON public.gym_event_registrations
  FOR EACH ROW EXECUTE FUNCTION public.protect_event_results();

-- ------------------------------------------------------------------------------
-- 2. Profiles: this policy exposed every column of every profile, not only the
--    leaderboard ones. The leaderboard view already covers that need.
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can view leaderboard info" ON public.profiles;

-- ------------------------------------------------------------------------------
-- 3. Coaching applications sent without an account include medical details, and
--    were readable by anyone.
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.trainer_clients') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can view own application" ON public.trainer_clients;
    CREATE POLICY "Users can view own application" ON public.trainer_clients
      FOR SELECT USING (auth.uid() = user_id);
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 4. Push subscriptions: anyone could read guest rows and change every row.
--    Devices now go through functions that need the device's own endpoint, a
--    long unguessable address only that browser knows.
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Allow anon and authenticated insert" ON public.user_push_subscriptions;
DROP POLICY IF EXISTS "Allow anon and authenticated update" ON public.user_push_subscriptions;
DROP POLICY IF EXISTS "Users can view their own push subscription" ON public.user_push_subscriptions;
DROP POLICY IF EXISTS "Users can update their own push subscription" ON public.user_push_subscriptions;

CREATE POLICY "Users can view their own push subscription" ON public.user_push_subscriptions
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users can update their own push subscription" ON public.user_push_subscriptions
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- NULL for the time or the switch keeps what the device already had.
CREATE OR REPLACE FUNCTION public.save_push_subscription(
  p_subscription JSONB,
  p_preferred_time TEXT DEFAULT NULL,
  p_reminders_enabled BOOLEAN DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_endpoint TEXT := p_subscription->>'endpoint';
BEGIN
  IF v_endpoint IS NULL OR v_endpoint NOT LIKE 'https://%' OR length(p_subscription::text) > 4096 THEN
    RAISE EXCEPTION 'Invalid push subscription';
  END IF;
  IF p_preferred_time IS NOT NULL AND p_preferred_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'Invalid reminder time';
  END IF;

  INSERT INTO public.user_push_subscriptions AS s
    (endpoint, user_id, subscription, preferred_time, streak_reminders_enabled)
  VALUES
    (v_endpoint, auth.uid(), p_subscription, COALESCE(p_preferred_time, '18:30'), COALESCE(p_reminders_enabled, true))
  ON CONFLICT (endpoint) DO UPDATE SET
    user_id = auth.uid(),
    subscription = EXCLUDED.subscription,
    preferred_time = COALESCE(p_preferred_time, s.preferred_time),
    streak_reminders_enabled = COALESCE(p_reminders_enabled, s.streak_reminders_enabled),
    updated_at = NOW();
END;
$$;

CREATE OR REPLACE FUNCTION public.disable_push_reminders(p_endpoint TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.user_push_subscriptions
  SET streak_reminders_enabled = false, updated_at = NOW()
  WHERE endpoint = p_endpoint;
$$;

GRANT EXECUTE ON FUNCTION public.save_push_subscription(JSONB, TEXT, BOOLEAN) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.disable_push_reminders(TEXT) TO anon, authenticated;

-- ------------------------------------------------------------------------------
-- 5. Rate limits, used by the Edge Functions.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rate_limits (
  key TEXT PRIMARY KEY,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  hits INTEGER NOT NULL DEFAULT 1
);
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.rate_limits TO service_role;

-- Counts one use of p_key. Returns false once p_max is passed in the window.
CREATE OR REPLACE FUNCTION public.take_rate_limit(p_key TEXT, p_max INTEGER, p_window_seconds INTEGER)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_window INTERVAL := make_interval(secs => p_window_seconds);
  v_hits INTEGER;
BEGIN
  IF random() < 0.01 THEN
    DELETE FROM public.rate_limits WHERE window_start < NOW() - INTERVAL '2 days';
  END IF;

  INSERT INTO public.rate_limits AS r (key) VALUES (p_key)
  ON CONFLICT (key) DO UPDATE SET
    hits = CASE WHEN r.window_start < NOW() - v_window THEN 1 ELSE r.hits + 1 END,
    window_start = CASE WHEN r.window_start < NOW() - v_window THEN NOW() ELSE r.window_start END
  RETURNING hits INTO v_hits;

  RETURN v_hits <= p_max;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.take_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.take_rate_limit(TEXT, INTEGER, INTEGER) TO service_role;

-- ------------------------------------------------------------------------------
-- 6. Scheduled emails. pg_net has no "timeout_ms" parameter and takes a JSONB
--    body, so both jobs failed on every run.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trigger_weekly_progress_reports()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  role_key TEXT := public.get_service_role_key();
BEGIN
  IF role_key <> '' THEN
    PERFORM net.http_post(
      url := 'https://qziimtjhbnpwwbjmjlcf.supabase.co/functions/v1/send-email',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || role_key),
      body := '{"action": "send-weekly-reports"}'::jsonb,
      timeout_milliseconds := 30000
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.trigger_trial_expiry_reminders()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  role_key TEXT := public.get_service_role_key();
BEGIN
  IF role_key <> '' THEN
    PERFORM net.http_post(
      url := 'https://qziimtjhbnpwwbjmjlcf.supabase.co/functions/v1/send-email',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || role_key),
      body := '{"action": "send-trial-expiry-reminders"}'::jsonb,
      timeout_milliseconds := 30000
    );
  END IF;
END;
$$;

-- Scheduling an existing job name replaces it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('weekly-progress-report', '0 9 * * 0', 'SELECT public.trigger_weekly_progress_reports();');
    PERFORM cron.schedule('trial-expiry-check', '0 8 * * *', 'SELECT public.trigger_trial_expiry_reminders();');
  END IF;
END $$;
