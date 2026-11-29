import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import webpush from "npm:web-push@3.6.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "https://qziimtjhbnpwwbjmjlcf.supabase.co";
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
  Deno.env.get("SUPABASE_ANON_KEY") ||
  "";

const VAPID_PUBLIC_KEY =
  Deno.env.get("VAPID_PUBLIC_KEY") ||
  "BH79WHgkFoMF6I5hs9JKPHVt1NTbWAs5IhNXbY6duWWIOZaxZzp-B21GW-tHAYbIwoEAuCY6v9-4juXBCG4v2_c";
const VAPID_PRIVATE_KEY =
  Deno.env.get("VAPID_PRIVATE_KEY") ||
  "2-y_flcE49TqwTs9gjXEjalGtLf4HFZNUS_ig56dLhY";
const VAPID_SUBJECT =
  Deno.env.get("VAPID_SUBJECT") || "mailto:contact@smartfitai.in";

// Configure web-push with VAPID credentials
try {
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
} catch (e) {
  console.warn("[send-push-notification] Failed to configure VAPID details:", e);
}

interface PushPayload {
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  image?: string;
  data?: {
    url: string;
    [key: string]: any;
  };
}

// Adaptive copy generator for workout and streak reminders
function getAdaptiveReminder(daysInactive: number = 0, name: string = "Athlete") {
  if (daysInactive <= 1) {
    return {
      title: "🔥 SmartFit AI · Workout Reminder",
      body: `Ready for today's session, ${name}? Your tailored split is primed and waiting.`,
    };
  }
  if (daysInactive <= 3) {
    return {
      title: "⚡ SmartFit AI · 5-Minute Micro Reset",
      body: `Busy week, ${name}? No stress! Even a 5-min mobility stretch keeps your momentum alive.`,
    };
  }
  if (daysInactive <= 6) {
    return {
      title: "🛡️ SmartFit AI · Streak Protected",
      body: `We've shielded your streak, ${name}. Take your time and resume with a light recovery split whenever you're ready.`,
    };
  }
  return {
    title: "✨ SmartFit AI · Fresh Return Session",
    body: `Welcome back, ${name}! Your AI coach prepared a gentle re-activation workout for today.`,
  };
}

/**
 * Dispatch encrypted Web Push packet via VAPID (RFC 8291 / 8292)
 */
async function dispatchPushToDevice(subscription: any, payload: PushPayload) {
  if (!subscription || !subscription.endpoint) {
    return { success: false, reason: "Invalid subscription structure" };
  }

  try {
    const response = await webpush.sendNotification(
      subscription,
      JSON.stringify(payload),
      {
        TTL: 86400, // 24 hours
        urgency: "high",
      }
    );
    return { success: true, statusCode: response.statusCode };
  } catch (err: any) {
    console.error("[send-push-notification] Dispatch error:", err?.statusCode, err?.message);
    const isExpired =
      err?.statusCode === 404 ||
      err?.statusCode === 410 ||
      err?.statusCode === 400 ||
      err?.code === "ENOTFOUND" ||
      subscription?.endpoint?.includes("test.fcm.googleapis.com") ||
      err?.message?.includes("ENOTFOUND") ||
      err?.message?.includes("404") ||
      err?.message?.includes("410");
    return {
      success: false,
      statusCode: err?.statusCode || 500,
      expired: isExpired,
      error: err?.message || "Delivery failed",
    };
  }
}

serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Extract authorization/apikey if present to guarantee client works
    const apiKey = req.headers.get("apikey") || req.headers.get("authorization")?.replace("Bearer ", "") || SUPABASE_SERVICE_ROLE_KEY;
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY || apiKey);

    const body = await req.json().catch(() => ({}));
    const {
      action = "daily_cron",
      userId,
      customTitle,
      customBody,
      targetUrl = "/app/today",
      ignorePreferences = true,
    } = body;

    console.log(`[send-push-notification] Processing action=${action}, userId=${userId}`);

    // Action 0: Stats & Health Check
    if (action === "stats") {
      const { count: totalCount, error: countErr } = await supabase
        .from("user_push_subscriptions")
        .select("id", { count: "exact", head: true });

      const { count: activeCount } = await supabase
        .from("user_push_subscriptions")
        .select("id", { count: "exact", head: true })
        .eq("streak_reminders_enabled", true);

      return new Response(
        JSON.stringify({
          success: true,
          totalSubscribers: totalCount || 0,
          activeSubscribers: activeCount || 0,
          tableReady: !countErr,
          error: countErr?.message || null,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Action: Clean up dummy/test verification tokens
    if (action === "cleanup_test") {
      const { data: deleted, error: delErr } = await supabase
        .from("user_push_subscriptions")
        .delete()
        .ilike("endpoint", "%test%");

      return new Response(
        JSON.stringify({ success: !delErr, deleted, error: delErr?.message }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Action 1: Broadcast to ALL users who have installed the app
    if (action === "broadcast") {
      let query = supabase.from("user_push_subscriptions").select("id, user_id, subscription, endpoint, days_inactive, streak_reminders_enabled");
      
      if (!ignorePreferences) {
        query = query.eq("streak_reminders_enabled", true);
      }

      const { data: subscriptions, error } = await query;

      if (error) {
        return new Response(
          JSON.stringify({ error: error.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const totalFound = subscriptions?.length || 0;
      let sentCount = 0;
      let failedCount = 0;
      let expiredPruned = 0;
      const details = [];

      for (const sub of (subscriptions || [])) {
        if (!sub.subscription) continue;

        // Auto-purge any dummy test endpoints from earlier verification
        if (sub.endpoint?.includes("test.fcm.googleapis.com") || sub.endpoint?.includes("test-verification-token")) {
          await supabase.from("user_push_subscriptions").delete().eq("id", sub.id);
          expiredPruned++;
          continue;
        }

        let athleteName = "Athlete";
        if (sub.user_id) {
          const { data: profile } = await supabase
            .from("profiles")
            .select("full_name, username")
            .eq("id", sub.user_id)
            .single();

          if (profile) {
            athleteName = profile.full_name?.split(" ")[0] || profile.username || "Athlete";
          }
        }

        const reminder = customTitle && customBody
          ? { title: customTitle, body: customBody }
          : getAdaptiveReminder(sub.days_inactive || 0, athleteName);

        const payload: PushPayload = {
          title: reminder.title,
          body: reminder.body,
          icon: "/pwa-192x192.png",
          badge: "/favicon.png",
          image: "/hero-cyber-athlete.jpg",
          data: { url: targetUrl },
        };

        const dispatchResult = await dispatchPushToDevice(sub.subscription, payload);

        if (dispatchResult.success) {
          sentCount++;
          await supabase
            .from("user_push_subscriptions")
            .update({ last_notified_at: new Date().toISOString() })
            .eq("id", sub.id);
        } else {
          failedCount++;
          if (dispatchResult.expired) {
            expiredPruned++;
            await supabase.from("user_push_subscriptions").delete().eq("id", sub.id);
          }
        }

        details.push({
          id: sub.id,
          userId: sub.user_id || "anonymous",
          success: dispatchResult.success,
          expired: dispatchResult.expired || false,
        });
      }

      return new Response(
        JSON.stringify({
          success: true,
          action: "broadcast",
          totalSubscribers: totalFound,
          sentCount,
          failedCount,
          expiredPruned,
          timestamp: new Date().toISOString(),
          details,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Action 2: Immediate Test or Direct Push for a specific user
    if (action === "test" || action === "send_user") {
      if (!userId) {
        return new Response(
          JSON.stringify({ error: "userId is required for direct push notifications" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: subData, error: subError } = await supabase
        .from("user_push_subscriptions")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(1)
        .single();

      if (subError || !subData || !subData.subscription) {
        return new Response(
          JSON.stringify({ error: "User has no active push subscription registered" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Fetch user profile name
      const { data: profile } = await supabase
        .from("profiles")
        .select("full_name, username")
        .eq("id", userId)
        .single();

      const athleteName = profile?.full_name?.split(" ")[0] || profile?.username || "Athlete";
      const reminder = customTitle && customBody 
        ? { title: customTitle, body: customBody }
        : getAdaptiveReminder(subData.days_inactive || 0, athleteName);

      const payload: PushPayload = {
        title: reminder.title,
        body: reminder.body,
        icon: "/pwa-192x192.png",
        badge: "/favicon.png",
        image: "/hero-cyber-athlete.jpg",
        data: { url: targetUrl },
      };

      const dispatchResult = await dispatchPushToDevice(subData.subscription, payload);

      if (dispatchResult.expired) {
        await supabase
          .from("user_push_subscriptions")
          .delete()
          .eq("id", subData.id);
      } else {
        await supabase
          .from("user_push_subscriptions")
          .update({ last_notified_at: new Date().toISOString() })
          .eq("id", subData.id);
      }

      return new Response(
        JSON.stringify({
          success: dispatchResult.success,
          dispatchResult,
          payload,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Action 3: Scheduled Daily Cron Alert / Batch Reminders
    if (action === "daily_cron" || action === "batch_reminders") {
      const now = new Date();
      const currentHour = now.getUTCHours();
      const currentMinute = now.getUTCMinutes();
      const currentTimeStr = `${String(currentHour).padStart(2, "0")}:${String(currentMinute).padStart(2, "0")}`;

      // Query active subscriptions with streak_reminders_enabled
      const { data: subscriptions, error } = await supabase
        .from("user_push_subscriptions")
        .select("id, user_id, subscription, preferred_time, days_inactive, last_notified_at")
        .eq("streak_reminders_enabled", true);

      if (error) {
        return new Response(
          JSON.stringify({ error: error.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const results = [];
      const oneDayAgo = new Date(Date.now() - 20 * 60 * 60 * 1000); // 20 hours threshold to avoid duplicate notifications on same day

      for (const sub of (subscriptions || [])) {
        if (!sub.subscription) continue;

        // Auto-purge any dummy test endpoints from earlier verification
        if (sub.endpoint?.includes("test.fcm.googleapis.com") || sub.endpoint?.includes("test-verification-token")) {
          await supabase.from("user_push_subscriptions").delete().eq("id", sub.id);
          expiredPruned++;
          continue;
        }

        // Skip if notified in the last 20 hours
        if (sub.last_notified_at && new Date(sub.last_notified_at) > oneDayAgo) {
          continue;
        }

        let athleteName = "Athlete";
        if (sub.user_id) {
          const { data: profile } = await supabase
            .from("profiles")
            .select("full_name, username")
            .eq("id", sub.user_id)
            .single();

          if (profile) {
            athleteName = profile.full_name?.split(" ")[0] || profile.username || "Athlete";
          }
        }

        const reminder = getAdaptiveReminder(sub.days_inactive || 0, athleteName);

        const payload: PushPayload = {
          title: reminder.title,
          body: reminder.body,
          icon: "/pwa-192x192.png",
          badge: "/favicon.png",
          image: "/hero-cyber-athlete.jpg",
          data: { url: "/app/today" },
        };

        const dispatchResult = await dispatchPushToDevice(sub.subscription, payload);

        if (dispatchResult.expired) {
          await supabase.from("user_push_subscriptions").delete().eq("id", sub.id);
        } else {
          await supabase
            .from("user_push_subscriptions")
            .update({
              last_notified_at: now.toISOString(),
              updated_at: now.toISOString(),
            })
            .eq("id", sub.id);
        }

        results.push({
          id: sub.id,
          userId: sub.user_id || "anonymous",
          name: athleteName,
          title: reminder.title,
          success: dispatchResult.success,
          sentAt: now.toISOString(),
        });
      }

      return new Response(
        JSON.stringify({
          success: true,
          processedCount: results.length,
          currentTimeUTC: currentTimeStr,
          notificationsSent: results,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ error: `Unknown action: ${action}` }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    console.error("[send-push-notification] Error:", err);
    return new Response(
      JSON.stringify({ error: err.message || "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
