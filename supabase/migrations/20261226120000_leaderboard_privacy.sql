-- ==============================================================================
-- Leave people off the XP leaderboard who chose to be private. Changes no user data.
-- Safe to run more than once.
-- ==============================================================================
CREATE OR REPLACE VIEW public.leaderboard AS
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
  WHERE p.xp > 0
    AND COALESCE(p.preferences->>'showOnLeaderboard', 'true') <> 'false'
    AND COALESCE(p.preferences->>'privacy', 'public') <> 'private';

REVOKE ALL ON public.leaderboard FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.leaderboard TO authenticated;
