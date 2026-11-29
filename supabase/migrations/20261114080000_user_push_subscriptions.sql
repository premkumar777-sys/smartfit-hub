-- SmartFit AI: User Push Subscriptions & Background Notifications Schema
CREATE TABLE IF NOT EXISTS public.user_push_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    endpoint TEXT NOT NULL,
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
    subscription JSONB NOT NULL,
    preferred_time TEXT DEFAULT '18:30',
    timezone TEXT DEFAULT 'UTC',
    streak_reminders_enabled BOOLEAN DEFAULT true,
    days_inactive INTEGER DEFAULT 0,
    last_notified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT unique_user_push_endpoint UNIQUE (endpoint)
);

-- Enable Row Level Security
ALTER TABLE public.user_push_subscriptions ENABLE ROW LEVEL SECURITY;

-- Allow anon and authenticated users to insert their push subscriptions
CREATE POLICY "Allow anon and authenticated insert"
    ON public.user_push_subscriptions
    FOR INSERT
    TO anon, authenticated
    WITH CHECK (true);

-- Allow anon and authenticated users to update their push subscriptions
CREATE POLICY "Allow anon and authenticated update"
    ON public.user_push_subscriptions
    FOR UPDATE
    TO anon, authenticated
    USING (true)
    WITH CHECK (true);

-- Allow selecting own subscription
CREATE POLICY "Users can view their own push subscription"
    ON public.user_push_subscriptions
    FOR SELECT
    TO anon, authenticated
    USING (auth.uid() = user_id OR user_id IS NULL);

-- Allow service role full access for cron jobs and notification dispatcher
CREATE POLICY "Service role full access to push subscriptions"
    ON public.user_push_subscriptions
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_user_push_preferred_time
    ON public.user_push_subscriptions(preferred_time);

CREATE INDEX IF NOT EXISTS idx_user_push_user_id
    ON public.user_push_subscriptions(user_id);

CREATE INDEX IF NOT EXISTS idx_user_push_endpoint
    ON public.user_push_subscriptions(endpoint);
