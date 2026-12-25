-- ==============================================================================
-- Checkouts started in the app through Instamojo's API. Each one is tied to the
-- signed-in account before the customer pays. Safe to run more than once.
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.payment_orders (
  payment_request_id TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL,
  amount NUMERIC(10,2) NOT NULL,
  duration_days INTEGER NOT NULL,
  billing_cycle TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payment_orders_user_id ON public.payment_orders(user_id);

-- RLS on with no policies: only the service role can read or write.
ALTER TABLE public.payment_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_orders FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.payment_orders TO service_role;

-- Replaces the version without p_payment_request_id. Calls without it still work.
DROP FUNCTION IF EXISTS public.process_instamojo_payment(TEXT, TEXT, NUMERIC, TEXT, INTEGER, TEXT);

CREATE OR REPLACE FUNCTION public.process_instamojo_payment(
  p_payment_id TEXT,
  p_buyer_email TEXT,
  p_amount NUMERIC,
  p_purpose TEXT,
  p_duration_days INTEGER,
  p_billing_cycle TEXT,
  p_payment_request_id TEXT DEFAULT NULL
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
  v_days INTEGER := p_duration_days;
  v_cycle TEXT := p_billing_cycle;
  v_order public.payment_orders%ROWTYPE;
BEGIN
  -- Claim the payment first. A concurrent duplicate waits here, then conflicts.
  INSERT INTO public.instamojo_payments (payment_id, buyer_email, amount, purpose, status)
  VALUES (p_payment_id, LOWER(p_buyer_email), p_amount, p_purpose, 'unmatched_user')
  ON CONFLICT (payment_id) DO NOTHING;

  IF NOT FOUND THEN
    -- Report what the first delivery did
    RETURN (
      SELECT jsonb_build_object(
        'status', 'duplicate',
        'original_status', p.status,
        'current_period_end', s.current_period_end
      )
      FROM public.instamojo_payments p
      LEFT JOIN public.subscriptions s ON s.id = p.subscription_id
      WHERE p.payment_id = p_payment_id
    );
  END IF;

  -- A checkout started in the app already knows its account and plan, whatever email
  -- was typed at Instamojo.
  SELECT * INTO v_order FROM public.payment_orders WHERE payment_request_id = p_payment_request_id;

  IF FOUND THEN
    v_user_id := v_order.user_id;
    -- Only the price we asked for buys the plan
    v_days := CASE WHEN v_order.amount = p_amount THEN v_order.duration_days END;
    v_cycle := v_order.billing_cycle;
  ELSE
    -- Match on auth.users: profiles.email can be edited by users.
    SELECT id INTO v_user_id
    FROM auth.users
    WHERE LOWER(email) = LOWER(p_buyer_email)
    ORDER BY created_at
    LIMIT 1;
  END IF;

  IF v_days IS NULL THEN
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
      + make_interval(days => v_days);

    IF v_sub_id IS NULL THEN
      INSERT INTO public.subscriptions (
        user_id, plan_id, plan_name, status, billing_cycle,
        current_period_start, current_period_end, cancel_at_period_end
      ) VALUES (
        v_user_id, 'premium', 'Premium', 'active', v_cycle,
        NOW(), v_new_end, false
      )
      RETURNING id INTO v_sub_id;
    ELSE
      -- Also upgrades a running trial to Premium.
      UPDATE public.subscriptions
      SET plan_id = 'premium',
          plan_name = 'Premium',
          billing_cycle = v_cycle,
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

REVOKE EXECUTE ON FUNCTION public.process_instamojo_payment(TEXT, TEXT, NUMERIC, TEXT, INTEGER, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_instamojo_payment(TEXT, TEXT, NUMERIC, TEXT, INTEGER, TEXT, TEXT)
  TO service_role;
