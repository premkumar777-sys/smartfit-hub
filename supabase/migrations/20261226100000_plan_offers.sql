-- ==============================================================================
-- Limited-time prices for the paid plans. An offer starts and ends by itself.
-- Example (times are Indian time):
--   INSERT INTO public.plan_offers (plan_id, price, label, starts_at, ends_at) VALUES
--     ('monthly_31', 499, 'New Year Offer', '2026-12-31 00:00+05:30', '2027-01-08 00:00+05:30');
-- To stop one early: UPDATE public.plan_offers SET ends_at = NOW() WHERE ends_at > NOW();
-- Safe to run more than once.
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.plan_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id TEXT NOT NULL CHECK (plan_id IN ('monthly_31', 'quarterly_90')),
  -- Instamojo's minimum is 9 rupees
  price INTEGER NOT NULL CHECK (price >= 9),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 30),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at > starts_at)
);

-- RLS on with no policies: only the service role can read or write the table.
ALTER TABLE public.plan_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plan_offers FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.plan_offers TO service_role;

-- The offers running right now, for the website and for checkout. If two overlap,
-- the customer gets the lower price. Upcoming offers stay private.
CREATE OR REPLACE FUNCTION public.current_offers()
RETURNS TABLE (plan_id TEXT, price INTEGER, label TEXT, ends_at TIMESTAMPTZ)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT DISTINCT ON (o.plan_id) o.plan_id, o.price, o.label, o.ends_at
  FROM public.plan_offers o
  WHERE o.starts_at <= NOW() AND o.ends_at > NOW()
  ORDER BY o.plan_id, o.price, o.ends_at DESC;
$$;
GRANT EXECUTE ON FUNCTION public.current_offers() TO anon, authenticated, service_role;
