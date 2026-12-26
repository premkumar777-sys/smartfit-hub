-- ==============================================================================
-- Lets the app save a person's setup. Only adds things; changes no existing data.
-- Safe to run more than once.
-- ==============================================================================

-- Not called "gender" on purpose. Older versions of the app try to save made-up body
-- details together with a "gender" column at every sign-in. While that column does not
-- exist, those saves fail, which protects people's real details.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS biological_sex TEXT;

-- Changes only the given settings and keeps all the others, even when two screens or
-- phones save at the same moment.
CREATE OR REPLACE FUNCTION public.merge_preferences(p_changes JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF jsonb_typeof(p_changes) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Settings must be an object';
  END IF;

  UPDATE public.profiles
  SET preferences = COALESCE(preferences, '{}'::jsonb) || p_changes
  WHERE id = auth.uid()
  RETURNING preferences INTO v_result;

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'No profile to save settings to';
  END IF;
  RETURN v_result;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.merge_preferences(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_preferences(JSONB) TO authenticated;
