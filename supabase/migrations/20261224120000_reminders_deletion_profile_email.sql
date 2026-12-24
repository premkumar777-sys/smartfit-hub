-- ==============================================================================
-- Reminders at each person's own time, complete account deletion, and profile
-- emails that always match the account. Safe to run more than once.
-- Run after 20261224110000.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Reminders at the chosen time
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_valid_timezone(p_timezone TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
  PERFORM NOW() AT TIME ZONE p_timezone;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END;
$$;

ALTER TABLE public.user_push_subscriptions
  ADD COLUMN IF NOT EXISTS last_reminded_on DATE,
  ADD COLUMN IF NOT EXISTS reminder_set_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- The app never sent a timezone, so 'UTC' only ever meant "unknown".
ALTER TABLE public.user_push_subscriptions ALTER COLUMN timezone DROP DEFAULT;
UPDATE public.user_push_subscriptions SET timezone = NULL
  WHERE timezone = 'UTC' OR NOT public.is_valid_timezone(timezone);
UPDATE public.user_push_subscriptions SET preferred_time = '18:30'
  WHERE preferred_time IS NULL OR preferred_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$';

-- One bad value would stop the reminder job for everyone.
ALTER TABLE public.user_push_subscriptions
  DROP CONSTRAINT IF EXISTS push_preferred_time_valid,
  DROP CONSTRAINT IF EXISTS push_timezone_valid;
ALTER TABLE public.user_push_subscriptions
  ADD CONSTRAINT push_preferred_time_valid
    CHECK (preferred_time IS NOT NULL AND preferred_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT push_timezone_valid
    CHECK (timezone IS NULL OR public.is_valid_timezone(timezone));

DROP FUNCTION IF EXISTS public.save_push_subscription(JSONB, TEXT, BOOLEAN);

-- NULL for the time, switch or timezone keeps what the device already had.
CREATE OR REPLACE FUNCTION public.save_push_subscription(
  p_subscription JSONB,
  p_preferred_time TEXT DEFAULT NULL,
  p_reminders_enabled BOOLEAN DEFAULT NULL,
  p_timezone TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_endpoint TEXT := p_subscription->>'endpoint';
  v_timezone TEXT := CASE WHEN public.is_valid_timezone(p_timezone) THEN p_timezone END;
BEGIN
  IF v_endpoint IS NULL OR v_endpoint NOT LIKE 'https://%' OR length(p_subscription::text) > 4096 THEN
    RAISE EXCEPTION 'Invalid push subscription';
  END IF;

  INSERT INTO public.user_push_subscriptions AS s
    (endpoint, user_id, subscription, preferred_time, streak_reminders_enabled, timezone)
  VALUES
    (v_endpoint, auth.uid(), p_subscription, COALESCE(p_preferred_time, '18:30'), COALESCE(p_reminders_enabled, true), v_timezone)
  ON CONFLICT (endpoint) DO UPDATE SET
    user_id = auth.uid(),
    subscription = EXCLUDED.subscription,
    preferred_time = COALESCE(p_preferred_time, s.preferred_time),
    streak_reminders_enabled = COALESCE(p_reminders_enabled, s.streak_reminders_enabled),
    timezone = COALESCE(v_timezone, s.timezone),
    -- Choosing a time that has already passed today starts tomorrow
    reminder_set_at = CASE
      WHEN COALESCE(p_preferred_time, s.preferred_time) <> s.preferred_time THEN NOW()
      ELSE s.reminder_set_at
    END,
    updated_at = NOW();
END;
$$;
GRANT EXECUTE ON FUNCTION public.save_push_subscription(JSONB, TEXT, BOOLEAN, TEXT) TO anon, authenticated;

-- Returns devices whose reminder time passed within the last three hours, which
-- allows for a late scheduler, and marks them so nobody is reminded twice a day.
CREATE OR REPLACE FUNCTION public.claim_due_reminders(p_limit INTEGER DEFAULT 100)
RETURNS TABLE (id UUID, user_id UUID, subscription JSONB, days_inactive INTEGER)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH clock AS (
    SELECT s.id,
      NOW() AT TIME ZONE COALESCE(s.timezone, 'Asia/Kolkata') AS local_now,
      s.preferred_time::time AS reminder_time
    FROM public.user_push_subscriptions s
    WHERE s.streak_reminders_enabled
  ),
  passed AS (
    SELECT c.id, c.local_now,
      make_interval(secs => mod(extract(epoch FROM c.local_now::time - c.reminder_time)::integer + 86400, 86400)) AS elapsed
    FROM clock c
  ),
  due AS (
    SELECT s.id, (p.local_now - p.elapsed)::date AS reminder_date
    FROM passed p
    JOIN public.user_push_subscriptions s ON s.id = p.id
    WHERE p.elapsed < INTERVAL '3 hours'
      AND NOW() - p.elapsed >= s.reminder_set_at
      AND s.last_reminded_on IS DISTINCT FROM (p.local_now - p.elapsed)::date
    LIMIT p_limit
    FOR UPDATE OF s SKIP LOCKED
  )
  UPDATE public.user_push_subscriptions t
  SET last_reminded_on = due.reminder_date, last_notified_at = NOW()
  FROM due
  WHERE t.id = due.id
  RETURNING t.id, t.user_id, t.subscription, t.days_inactive;
$$;
REVOKE EXECUTE ON FUNCTION public.claim_due_reminders(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_reminders(INTEGER) TO service_role;

-- ------------------------------------------------------------------------------
-- 2. Complete account deletion
-- ------------------------------------------------------------------------------
-- Giveaway entries only stored a typed email, so link new ones to the account.
DO $$
BEGIN
  IF to_regclass('public.giveaway_entries') IS NOT NULL THEN
    ALTER TABLE public.giveaway_entries
      ADD COLUMN IF NOT EXISTS user_id UUID DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

-- Every file the user uploaded, in any bucket. Files must be removed through the
-- Storage API, so this only lists them.
CREATE OR REPLACE FUNCTION public.list_user_files(p_user_id UUID)
RETURNS TABLE (bucket_id TEXT, name TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT o.bucket_id, o.name
  FROM storage.objects o
  WHERE o.owner_id = p_user_id::text
    OR (o.bucket_id IN ('nutrition-images', 'avatars') AND split_part(o.name, '/', 1) = p_user_id::text)
  LIMIT 500;
$$;

-- Removes rows that deleting the login does not remove by itself. Payment records in
-- instamojo_payments stay, unlinked from the account, for accounting.
CREATE OR REPLACE FUNCTION public.delete_user_data(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email TEXT;
BEGIN
  SELECT LOWER(email) INTO v_email FROM auth.users WHERE id = p_user_id;

  IF to_regclass('public.trainer_clients') IS NOT NULL THEN
    DELETE FROM public.trainer_clients WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.giveaway_entries') IS NOT NULL THEN
    DELETE FROM public.giveaway_entries
    WHERE user_id = p_user_id OR (user_id IS NULL AND LOWER(email) = v_email);
  END IF;
  IF to_regclass('public.gym_event_registrations') IS NOT NULL THEN
    DELETE FROM public.gym_event_registrations WHERE user_id = p_user_id;
  END IF;

  DELETE FROM public.email_logs WHERE LOWER(recipient_email) = v_email;
  DELETE FROM public.email_otps WHERE LOWER(email) = v_email;
  DELETE FROM public.password_resets WHERE LOWER(email) = v_email;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.list_user_files(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.delete_user_data(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_user_files(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_user_data(UUID) TO service_role;

-- ------------------------------------------------------------------------------
-- 3. profiles.email always copies the account's real email. Password resets look
--    accounts up by it, so a borrowed address could block its owner's reset.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.keep_profile_email()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.email := (SELECT LOWER(u.email) FROM auth.users u WHERE u.id = NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS keep_profile_email ON public.profiles;
CREATE TRIGGER keep_profile_email
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.keep_profile_email();

UPDATE public.profiles p SET email = LOWER(u.email)
FROM auth.users u
WHERE u.id = p.id AND p.email IS DISTINCT FROM LOWER(u.email);
