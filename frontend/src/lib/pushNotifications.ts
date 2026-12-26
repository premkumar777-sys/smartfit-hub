import { supabase } from "@/integrations/supabase/client";
import { localDateKey } from "@/lib/date";

export const VAPID_PUBLIC_KEY =
  import.meta.env.VITE_VAPID_PUBLIC_KEY ||
  "BH79WHgkFoMF6I5hs9JKPHVt1NTbWAs5IhNXbY6duWWIOZaxZzp-B21GW-tHAYbIwoEAuCY6v9-4juXBCG4v2_c";

const LOCAL_STORAGE_KEY = "smartfit_push_subscription";
const LOCAL_REMINDER_TIME_KEY = "smartfit_preferred_reminder_time";
const LOCAL_OPT_OUT_KEY = "smartfit_push_opted_out";
const LOCAL_STREAK_REMINDERS_KEY = "smartfit_streak_reminders";

const getTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || null;

/** Whether reminders are switched on for this device */
export function areStreakRemindersEnabled(): boolean {
  return localStorage.getItem(LOCAL_STREAK_REMINDERS_KEY) !== "false";
}

/**
 * Convert URL-safe base64 string to Uint8Array for applicationServerKey
 */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Return this device's push subscription, replacing one made with an older VAPID key.
 * Push services reject messages signed with a different key from the one subscribed with.
 */
async function getOrCreateSubscription(registration: ServiceWorkerRegistration): Promise<PushSubscription> {
  const currentKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
  const existing = await registration.pushManager.getSubscription();

  if (existing) {
    const existingKey = existing.options.applicationServerKey;
    const usesOldKey =
      existingKey !== null &&
      new Uint8Array(existingKey).join() !== currentKey.join();
    if (!usesOldKey) return existing;
    await existing.unsubscribe();
  }

  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: currentKey as BufferSource,
  });
}

export function isPushSupported(): boolean {
  if (typeof window === "undefined") return false;
  return (
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

export function getNotificationPermission(): NotificationPermission {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "denied";
  }
  return Notification.permission;
}

/**
 * Get adaptive empathetic message based on inactive days
 */
export function getAdaptiveReminder(daysInactive: number = 0, name: string = "Athlete") {
  if (daysInactive <= 1) {
    return {
      title: "SmartFit AI · Workout Reminder",
      body: `Ready for today’s session, ${name}? Your tailored split is primed and waiting.`,
    };
  }
  if (daysInactive <= 3) {
    return {
      title: "SmartFit AI · 5-Minute Micro Reset",
      body: `Busy week, ${name}? No stress! Even a 5-min mobility stretch keeps your momentum alive.`,
    };
  }
  if (daysInactive <= 6) {
    return {
      title: "SmartFit AI · Streak Protected 🛡️",
      body: `We’ve shielded your streak, ${name}. Take your time and resume with a light recovery split whenever you're ready.`,
    };
  }
  return {
    title: "SmartFit AI · Fresh Return Session",
    body: `Welcome back, ${name}! Your AI coach prepared a gentle re-activation workout for today.`,
  };
}

/**
 * Subscribe user to browser push notifications using standard Web Push VAPID
 */
export async function subscribeToPush(
  userId?: string | null,
  preferredTime: string = "18:30"
): Promise<{ success: boolean; error?: string; subscription?: PushSubscription }> {
  if (!isPushSupported()) {
    return { success: false, error: "Push notifications are not supported by this browser." };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      return { success: false, error: "Notification permission was not granted." };
    }

    const registration = await navigator.serviceWorker.ready;
    const subscription = await getOrCreateSubscription(registration);

    const subscriptionData = subscription.toJSON();

    // Persist locally for guest / offline mode
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(subscriptionData));
    localStorage.setItem(LOCAL_REMINDER_TIME_KEY, preferredTime);
    localStorage.removeItem(LOCAL_OPT_OUT_KEY);
    localStorage.removeItem(LOCAL_STREAK_REMINDERS_KEY);

    // Sync to Supabase for all installed devices (both authenticated and guest athletes)
    const endpoint = subscriptionData.endpoint;
    if (endpoint) {
      try {
        const { error } = await supabase.rpc("save_push_subscription", {
          p_subscription: subscriptionData,
          p_preferred_time: preferredTime,
          p_reminders_enabled: true,
          p_timezone: getTimezone(),
        });
        if (error) throw error;
      } catch (dbErr) {
        console.warn("Could not sync push subscription to Supabase:", dbErr);
      }
    }

    return { success: true, subscription };
  } catch (err: any) {
    console.error("Failed to subscribe to push notifications:", err);
    return { success: false, error: err.message || "Failed to subscribe" };
  }
}

/**
 * Unsubscribe user from browser push notifications
 */
export async function unsubscribeFromPush(userId?: string | null): Promise<boolean> {
  if (!isPushSupported()) return false;

  // Remember the choice, or the next app start would sign this device up again
  localStorage.setItem(LOCAL_OPT_OUT_KEY, "true");

  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      await subscription.unsubscribe();
    }

    const endpoint = subscription?.endpoint;
    localStorage.removeItem(LOCAL_STORAGE_KEY);

    if (endpoint) {
      await supabase.rpc("disable_push_reminders", { p_endpoint: endpoint });
    } else if (userId) {
      await supabase
        .from("user_push_subscriptions")
        .update({ streak_reminders_enabled: false, updated_at: new Date().toISOString() })
        .eq("user_id", userId);
    }

    return true;
  } catch (err) {
    console.error("Failed to unsubscribe from push notifications:", err);
    return false;
  }
}

/**
 * Get athlete's saved reminder time
 */
export function getPreferredReminderTime(): string {
  if (typeof window === "undefined") return "18:30";
  return localStorage.getItem(LOCAL_REMINDER_TIME_KEY) || "18:30";
}

/**
 * Update athlete's reminder time and streak check-in settings
 */
export async function updateReminderSettings(
  userId?: string | null,
  preferredTime: string = "18:30",
  streakReminders: boolean = true
): Promise<boolean> {
  try {
    localStorage.setItem(LOCAL_REMINDER_TIME_KEY, preferredTime);
    localStorage.setItem(LOCAL_STREAK_REMINDERS_KEY, String(streakReminders));

    // This device, whether or not anyone is signed in
    const registration = await navigator.serviceWorker?.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    if (subscription) {
      const { error } = await supabase.rpc("save_push_subscription", {
        p_subscription: subscription.toJSON(),
        p_preferred_time: preferredTime,
        p_reminders_enabled: streakReminders,
        p_timezone: getTimezone(),
      });
      if (error) throw error;
    }

    // The same person's other devices
    if (userId) {
      const { error } = await supabase
        .from("user_push_subscriptions")
        .update({
          preferred_time: preferredTime,
          streak_reminders_enabled: streakReminders,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", userId);
      if (error) throw error;
    }
    return true;
  } catch (err) {
    console.error("Failed to update reminder settings:", err);
    return false;
  }
}

/**
 * In-browser offline / background scheduler
 * Checks every minute if current local time matches athlete's preferred reminder time,
 * firing a rich notification once per calendar day even if backend network is delayed.
 */
let schedulerIntervalId: any = null;

export function initLocalNotificationScheduler(name: string = "Athlete") {
  if (typeof window === "undefined" || !isPushSupported()) return;
  if (schedulerIntervalId) return; // Already running

  const checkAndNotify = async () => {
    if (Notification.permission !== "granted") return;
    if (localStorage.getItem(LOCAL_OPT_OUT_KEY) || !areStreakRemindersEnabled()) return;

    const preferredTime = getPreferredReminderTime(); // e.g. "18:30"
    const now = new Date();
    const currentHour = String(now.getHours()).padStart(2, "0");
    const currentMin = String(now.getMinutes()).padStart(2, "0");
    const currentTimeStr = `${currentHour}:${currentMin}`;

    const todayDateKey = localDateKey(now);
    const lastFiredKey = `smartfit_last_reminder_date`;

    if (currentTimeStr === preferredTime) {
      const alreadyFiredToday = localStorage.getItem(lastFiredKey) === todayDateKey;
      if (!alreadyFiredToday) {
        localStorage.setItem(lastFiredKey, todayDateKey);

        const reminder = getAdaptiveReminder(0, name);
        try {
          const registration = await navigator.serviceWorker.ready;
          await registration.showNotification(reminder.title, {
            body: reminder.body,
            icon: "/pwa-192x192.png",
            badge: "/favicon.png",
            image: "/hero-cyber-athlete.jpg",
            data: { url: "/app/today" },
            vibrate: [200, 100, 200, 100, 200],
            // Same tag as sw-push-handler.js, so the server reminder replaces this one
            tag: "smartfit-reminder",
            renotify: true,
            actions: [
              { action: "start", title: "🔥 Start Workout" },
              { action: "plan", title: "📊 View Plan" },
            ],
          });
        } catch (_) {
          try {
            new Notification(reminder.title, {
              body: reminder.body,
              icon: "/pwa-192x192.png",
              image: "/hero-cyber-athlete.jpg",
            });
          } catch (e) {
            console.warn("Local notification trigger skipped:", e);
          }
        }
      }
    }
  };

  // Run initial check and set periodic check every 30 seconds
  checkAndNotify();
  schedulerIntervalId = setInterval(checkAndNotify, 30000);
}

/**
 * Trigger an immediate test notification to verify the pipeline
 */
export async function triggerTestNotification(name: string = "Athlete"): Promise<boolean> {
  if (!isPushSupported()) return false;

  const reminder = getAdaptiveReminder(0, name);

  if (Notification.permission === "granted") {
    try {
      const registration = await navigator.serviceWorker.ready;
      await registration.showNotification(reminder.title, {
        body: reminder.body,
        icon: "/pwa-192x192.png",
        badge: "/favicon.png",
        image: "/hero-cyber-athlete.jpg",
        data: { url: "/app/today" },
        vibrate: [200, 100, 200, 100, 200],
        tag: "smartfit-test",
        renotify: true,
        actions: [
          { action: "start", title: "🔥 Start Workout" },
          { action: "plan", title: "📊 View Plan" },
        ],
      });
      return true;
    } catch (_) {
      try {
        new Notification(reminder.title, {
          body: reminder.body,
          icon: "/pwa-192x192.png",
          image: "/hero-cyber-athlete.jpg",
        });
        return true;
      } catch (e) {
        console.error("Test notification failed", e);
        return false;
      }
    }
  }

  return false;
}

/**
 * Fetch push notification analytics (Total installed devices & active subscribers)
 */
export async function getPushNotificationStats(): Promise<{
  totalSubscribers: number;
  activeSubscribers: number;
  tableReady: boolean;
  error?: string | null;
}> {
  try {
    const { data, error } = await supabase.functions.invoke("send-push-notification", {
      body: { action: "stats" },
    });

    if (error || !data) {
      // Fallback direct table query if Edge Function returned error
      const { count: total } = await supabase
        .from("user_push_subscriptions")
        .select("id", { count: "exact", head: true });

      const { count: active } = await supabase
        .from("user_push_subscriptions")
        .select("id", { count: "exact", head: true })
        .eq("streak_reminders_enabled", true);

      return {
        totalSubscribers: total || 0,
        activeSubscribers: active || 0,
        tableReady: true,
      };
    }

    return data;
  } catch (err: any) {
    return {
      totalSubscribers: 0,
      activeSubscribers: 0,
      tableReady: false,
      error: err.message,
    };
  }
}

/**
 * Broadcast an instant push notification to ALL users who installed the app
 */
export async function broadcastPushToAllUsers(options: {
  title?: string;
  body?: string;
  targetUrl?: string;
  ignorePreferences?: boolean;
}): Promise<{
  success: boolean;
  totalSubscribers?: number;
  sentCount?: number;
  failedCount?: number;
  expiredPruned?: number;
  error?: string;
}> {
  try {
    const { data, error } = await supabase.functions.invoke("send-push-notification", {
      body: {
        action: "broadcast",
        customTitle: options.title,
        customBody: options.body,
        targetUrl: options.targetUrl || "/app/today",
        ignorePreferences: options.ignorePreferences ?? true,
      },
    });

    if (error) {
      throw new Error(error.message || "Failed to broadcast notifications");
    }

    return data;
  } catch (err: any) {
    console.error("Broadcast push error:", err);
    return {
      success: false,
      error: err.message || "Broadcast dispatch failed",
    };
  }
}

/**
 * Manually trigger the daily cron push algorithm
 */
export async function triggerDailyCronPush(): Promise<{
  success: boolean;
  processedCount?: number;
  error?: string;
}> {
  try {
    const { data, error } = await supabase.functions.invoke("send-push-notification", {
      body: { action: "daily_cron" },
    });

    if (error) {
      throw new Error(error.message || "Failed to trigger cron");
    }

    return data;
  } catch (err: any) {
    return {
      success: false,
      error: err.message,
    };
  }
}

/**
 * Automatically sync existing push subscription from browser cache/serviceWorker to Supabase
 * Runs silently on app boot so users who already granted permission are instantly registered in Supabase
 */
export async function syncExistingPushSubscription(): Promise<void> {
  if (typeof window === "undefined" || !isPushSupported()) return;
  if (getNotificationPermission() !== "granted") return;
  if (localStorage.getItem(LOCAL_OPT_OUT_KEY)) return;

  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await getOrCreateSubscription(registration);

    if (subscription) {
      const subscriptionData = subscription.toJSON();
      const endpoint = subscriptionData.endpoint;

      if (endpoint) {
        // The time and on/off switch are left out, so the saved choices are kept
        const { error } = await supabase.rpc("save_push_subscription", {
          p_subscription: subscriptionData,
          p_timezone: getTimezone(),
        });
        if (error) throw error;
        console.log("Push subscription auto-synced to Supabase for installed device.");
      }
    }
  } catch (err) {
    console.warn("Silent push subscription auto-sync skipped:", err);
  }
}
