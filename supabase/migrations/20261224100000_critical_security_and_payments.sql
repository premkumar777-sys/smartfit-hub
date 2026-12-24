-- ==============================================================================
-- Critical security fixes and reliable Instamojo payment processing.
-- Safe to run more than once.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. The service role key must never be readable through the public API.
--    Postgres lets everyone execute new functions unless it is revoked.
-- ------------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.get_service_role_key() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.trigger_weekly_progress_reports() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.trigger_trial_expiry_reminders() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 2. Admin check: raw_user_meta_data is editable by the user, so it must not
--    grant admin. Only confirmed addresses on this list are admins.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users
    WHERE id = auth.uid()
    AND email_confirmed_at IS NOT NULL
    AND LOWER(email) IN (
      'eslavathpremkumar17@gmail.com',
      'psainik92@gmail.com',
      'admin@smartfitai.in'
    )
  );
$$;

-- ------------------------------------------------------------------------------
-- 3. Subscriptions: remove the policy that applied to every role. The earlier
--    lockdown migration missed it because it has a different name.
-- ------------------------------------------------------------------------------
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Service role can manage subscriptions" ON public.subscriptions;

-- ------------------------------------------------------------------------------
-- 4. Bring the subscriptions table to the shape the code expects, whichever
--    setup script created it.
-- ------------------------------------------------------------------------------
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS plan_id TEXT,
  ADD COLUMN IF NOT EXISTS plan_name TEXT,
  ADD COLUMN IF NOT EXISTS billing_cycle TEXT,
  ADD COLUMN IF NOT EXISTS current_period_start TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS current_period_end TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancel_at_period_end BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- schema.sql only allowed 'monthly' and 'yearly', which rejected trials.
ALTER TABLE public.subscriptions DROP CONSTRAINT IF EXISTS subscriptions_billing_cycle_check;
ALTER TABLE public.subscriptions ADD CONSTRAINT subscriptions_billing_cycle_check
  CHECK (billing_cycle IN ('free', 'trial', 'monthly', 'quarterly', 'yearly')) NOT VALID;

DO $$
BEGIN
  -- One setup script made email mandatory, but neither trials nor payments set it.
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'subscriptions' AND column_name = 'email'
  ) THEN
    ALTER TABLE public.subscriptions ALTER COLUMN email DROP NOT NULL;
  END IF;

  -- subscriptions.plan_id may reference plans, which had no trial row.
  IF to_regclass('public.plans') IS NOT NULL THEN
    INSERT INTO public.plans (id, name, description, price_monthly, price_yearly, is_active)
    VALUES
      ('trial', '7-Day Trial', 'Free 7-day trial', 0, 0, false),
      ('premium', 'Premium', 'Unlock your full fitness potential', 69900, 0, true)
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 5. Payment ledger. One row per Instamojo payment, so a repeated webhook can
--    never extend access twice, and unmatched payments are never lost.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.instamojo_payments (
  payment_id TEXT PRIMARY KEY,
  buyer_email TEXT NOT NULL,
  amount NUMERIC(10,2) NOT NULL,
  purpose TEXT,
  status TEXT NOT NULL CHECK (status IN ('activated', 'unmatched_user', 'unknown_amount')),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  subscription_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- RLS on with no policies: only the service role can read or write.
ALTER TABLE public.instamojo_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.instamojo_payments FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.instamojo_payments TO service_role;

-- p_duration_days is NULL when the amount is not a known plan price.
CREATE OR REPLACE FUNCTION public.process_instamojo_payment(
  p_payment_id TEXT,
  p_buyer_email TEXT,
  p_amount NUMERIC,
  p_purpose TEXT,
  p_duration_days INTEGER,
  p_billing_cycle TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_status TEXT;
  v_user_id UUID;
  v_sub_id UUID;
  v_current_end TIMESTAMPTZ;
  v_new_end TIMESTAMPTZ;
BEGIN
  -- Claim the payment first. A concurrent duplicate waits here, then conflicts.
  INSERT INTO public.instamojo_payments (payment_id, buyer_email, amount, purpose, status)
  VALUES (p_payment_id, LOWER(p_buyer_email), p_amount, p_purpose, 'unmatched_user')
  ON CONFLICT (payment_id) DO NOTHING;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'duplicate');
  END IF;

  -- Match on auth.users: profiles.email can be edited by users.
  SELECT id INTO v_user_id
  FROM auth.users
  WHERE LOWER(email) = LOWER(p_buyer_email)
  ORDER BY created_at
  LIMIT 1;

  IF p_duration_days IS NULL THEN
    v_status := 'unknown_amount';
  ELSIF v_user_id IS NULL THEN
    v_status := 'unmatched_user';
  ELSE
    v_status := 'activated';
    -- Two different payments by one user must extend one after the other.
    PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));

    SELECT id, current_period_end INTO v_sub_id, v_current_end
    FROM public.subscriptions
    WHERE user_id = v_user_id AND status = 'active'
    ORDER BY current_period_end DESC NULLS LAST
    LIMIT 1;

    v_new_end := GREATEST(COALESCE(v_current_end, NOW()), NOW())
      + make_interval(days => p_duration_days);

    IF v_sub_id IS NULL THEN
      INSERT INTO public.subscriptions (
        user_id, plan_id, plan_name, status, billing_cycle,
        current_period_start, current_period_end, cancel_at_period_end
      ) VALUES (
        v_user_id, 'premium', 'Premium', 'active', p_billing_cycle,
        NOW(), v_new_end, false
      )
      RETURNING id INTO v_sub_id;
    ELSE
      -- Also upgrades a running trial to Premium.
      UPDATE public.subscriptions
      SET plan_id = 'premium',
          plan_name = 'Premium',
          billing_cycle = p_billing_cycle,
          current_period_end = v_new_end,
          updated_at = NOW()
      WHERE id = v_sub_id;
    END IF;
  END IF;

  UPDATE public.instamojo_payments
  SET status = v_status, user_id = v_user_id, subscription_id = v_sub_id
  WHERE payment_id = p_payment_id;

  RETURN jsonb_build_object(
    'status', v_status,
    'user_id', v_user_id,
    'subscription_id', v_sub_id,
    'current_period_end', v_new_end
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.process_instamojo_payment(TEXT, TEXT, NUMERIC, TEXT, INTEGER, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_instamojo_payment(TEXT, TEXT, NUMERIC, TEXT, INTEGER, TEXT)
  TO service_role;
