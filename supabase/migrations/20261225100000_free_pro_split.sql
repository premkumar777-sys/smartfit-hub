-- ==============================================================================
-- Free and Pro plans. Nothing is limited until the switch below is turned on:
--   UPDATE public.paywall_settings SET enabled = true;
-- and off again with enabled = false. Safe to run more than once.
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.paywall_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  enabled BOOLEAN NOT NULL DEFAULT false
);
INSERT INTO public.paywall_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.paywall_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.paywall_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.paywall_settings TO service_role;

-- Pro means a paid plan or trial that has not ended, or an admin.
CREATE OR REPLACE FUNCTION public.is_pro_user(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.subscriptions s
    WHERE s.user_id = p_user_id
      AND s.status = 'active'
      AND COALESCE(s.plan_id, 'premium') <> 'free'
      -- Rows from the first setup script stored the end date in expires_at
      AND COALESCE(s.current_period_end, (to_jsonb(s)->>'expires_at')::timestamptz) > NOW()
  ) OR EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = p_user_id
      AND u.email_confirmed_at IS NOT NULL
      AND LOWER(u.email) IN (
        'eslavathpremkumar17@gmail.com',
        'psainik92@gmail.com',
        'admin@smartfitai.in'
      )
  );
$$;

-- For the Edge Functions: may this user use Pro features right now?
CREATE OR REPLACE FUNCTION public.has_pro_features(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT NOT (SELECT enabled FROM public.paywall_settings) OR public.is_pro_user(p_user_id);
$$;

-- For the website: the signed-in user's own plan.
CREATE OR REPLACE FUNCTION public.my_access()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'paywall', (SELECT enabled FROM public.paywall_settings),
    'pro', public.is_pro_user(auth.uid())
  );
$$;

REVOKE EXECUTE ON FUNCTION public.is_pro_user(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.has_pro_features(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_pro_user(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.has_pro_features(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.my_access() TO anon, authenticated;

-- Gives back one use, when the AI failed and the user got nothing for it.
CREATE OR REPLACE FUNCTION public.refund_rate_limit(p_key TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.rate_limits SET hits = GREATEST(hits - 1, 0) WHERE key = p_key;
$$;
REVOKE EXECUTE ON FUNCTION public.refund_rate_limit(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_rate_limit(TEXT) TO service_role;

-- Same as before, except that old counters are kept for 8 days instead of 2:
-- the weekly workout plan limit needs a full week of history.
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
    DELETE FROM public.rate_limits WHERE window_start < NOW() - INTERVAL '8 days';
  END IF;

  INSERT INTO public.rate_limits AS r (key) VALUES (p_key)
  ON CONFLICT (key) DO UPDATE SET
    hits = CASE WHEN r.window_start < NOW() - v_window THEN 1 ELSE r.hits + 1 END,
    window_start = CASE WHEN r.window_start < NOW() - v_window THEN NOW() ELSE r.window_start END
  RETURNING hits INTO v_hits;

  RETURN v_hits <= p_max;
END;
$$;
