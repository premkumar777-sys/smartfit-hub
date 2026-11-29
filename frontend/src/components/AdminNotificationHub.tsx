import { useState, useEffect } from "react";
import {
  BellRing,
  Send,
  Users,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Sparkles,
  Flame,
  ShieldCheck,
  Smartphone,
  ExternalLink,
  Layers,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  getPushNotificationStats,
  broadcastPushToAllUsers,
  triggerDailyCronPush,
  subscribeToPush,
} from "@/lib/pushNotifications";

const ADMIN_EMAILS = [
  'eslavathpremkumar17@gmail.com',
  '24r01a66t7@cmrithyderabad.edu.in'
];

interface AdminNotificationHubProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const PRESET_TEMPLATES = [
  {
    label: "🔥 Workout Ready",
    title: "🔥 SmartFit AI · Today's Split is Primed!",
    body: "Your personalized workout split is calculated and ready. Step onto the floor and claim today's gains!",
    url: "/app/today",
  },
  {
    label: "🥗 Meal Tracker",
    title: "🥗 SmartFit AI · Hit Your Daily Protein Target",
    body: "Quick midday check-in! Snap your lunch with AI Vision to ensure your macronutrients stay on track.",
    url: "/nutrition",
  },
  {
    label: "🛡️ Streak Shield",
    title: "🛡️ SmartFit AI · Streak Protection Alert",
    body: "Don't let your streak break tonight! Even a 5-minute core burn or stretch keeps your streak shield burning.",
    url: "/dashboard",
  },
  {
    label: "🚀 App Update",
    title: "⚡ SmartFit AI · 60 FPS Pose Engine Live!",
    body: "Experience our ultra-fluid cyberpunk live rep counter with real-time range-of-motion depth tracking.",
    url: "/workout-session",
  },
];

export function AdminNotificationHub({ open, onOpenChange }: AdminNotificationHubProps) {
  const [stats, setStats] = useState<{
    totalSubscribers: number;
    activeSubscribers: number;
    tableReady: boolean;
    error?: string | null;
  }>({
    totalSubscribers: 0,
    activeSubscribers: 0,
    tableReady: false,
  });

  const [isAdminUser, setIsAdminUser] = useState<boolean | null>(null);
  const [deviceEnrolled, setDeviceEnrolled] = useState<boolean>(false);
  const [enrolling, setEnrolling] = useState(false);
  const [loadingStats, setLoadingStats] = useState(false);
  const [sending, setSending] = useState(false);
  const [cronRunning, setCronRunning] = useState(false);

  // Form state
  const [title, setTitle] = useState(PRESET_TEMPLATES[0].title);
  const [message, setMessage] = useState(PRESET_TEMPLATES[0].body);
  const [targetUrl, setTargetUrl] = useState(PRESET_TEMPLATES[0].url);

  // Result state
  const [lastDispatchResult, setLastDispatchResult] = useState<any>(null);

  const checkDeviceEnrollment = async () => {
    if (typeof window !== "undefined" && "Notification" in window) {
      if (Notification.permission === "granted" && "serviceWorker" in navigator) {
        try {
          const reg = await navigator.serviceWorker.ready;
          const sub = await reg.pushManager.getSubscription();
          setDeviceEnrolled(Boolean(sub));
        } catch (_) {
          setDeviceEnrolled(false);
        }
      } else {
        setDeviceEnrolled(false);
      }
    }
  };

  const handleEnrollDevice = async () => {
    setEnrolling(true);
    try {
      const { data } = await supabase.auth.getUser();
      const res = await subscribeToPush(data.user?.id || null);
      if (res.success) {
        setDeviceEnrolled(true);
        toast.success("This device is now registered to receive push notifications!");
        await fetchStats();
      } else {
        toast.error("Enrollment failed", { description: res.error || "Permission denied in browser settings." });
      }
    } catch (err: any) {
      toast.error("Error", { description: err.message });
    } finally {
      setEnrolling(false);
    }
  };

  const fetchStats = async () => {
    setLoadingStats(true);
    try {
      const data = await getPushNotificationStats();
      setStats(data);
    } catch (err: any) {
      console.warn("Failed to load push stats", err);
    } finally {
      setLoadingStats(false);
    }
  };

  useEffect(() => {
    if (open) {
      supabase.auth.getUser().then(({ data: { user } }) => {
        const isAdm = Boolean(
          user?.email && ADMIN_EMAILS.some((e) => e.toLowerCase() === user.email?.toLowerCase())
        );
        setIsAdminUser(isAdm);
        if (isAdm) {
          fetchStats();
          checkDeviceEnrollment();
          setLastDispatchResult(null);
        }
      });
    }
  }, [open]);

  const handleApplyTemplate = (tmpl: (typeof PRESET_TEMPLATES)[0]) => {
    setTitle(tmpl.title);
    setMessage(tmpl.body);
    setTargetUrl(tmpl.url);
    toast.info(`Applied template: ${tmpl.label}`);
  };

  const handleBroadcast = async () => {
    if (!title.trim() || !message.trim()) {
      toast.error("Please fill in both title and message");
      return;
    }

    setSending(true);
    setLastDispatchResult(null);

    try {
      const result = await broadcastPushToAllUsers({
        title,
        body: message,
        targetUrl,
        ignorePreferences: true, // Send to all registered devices
      });

      setLastDispatchResult(result);

      if (result.success) {
        toast.success(`Dispatched to ${result.sentCount || 0} devices!`, {
          description: `Total subscribers: ${result.totalSubscribers || 0} (${result.failedCount || 0} failed / pruned)`,
        });
        // Refresh counts
        fetchStats();
      } else {
        toast.error("Broadcast failed", {
          description: result.error || "Check if Supabase function and tables are active.",
        });
      }
    } catch (err: any) {
      toast.error("Dispatch Error", { description: err.message });
    } finally {
      setSending(false);
    }
  };

  const handleTriggerDailyCron = async () => {
    setCronRunning(true);
    try {
      const result = await triggerDailyCronPush();
      if (result.success) {
        toast.success(`Daily Cron Executed: ${result.processedCount ?? 0} reminders sent!`);
      } else {
        toast.error("Cron trigger failed", { description: result.error });
      }
    } catch (err: any) {
      toast.error("Cron error", { description: err.message });
    } finally {
      setCronRunning(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl w-[95vw] rounded-2xl bg-[#0a0d0c] border border-white/15 text-white p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-[#00FF9C]/10 border border-[#00FF9C]/30 flex items-center justify-center text-[#00FF9C]">
                <BellRing className="w-5 h-5 animate-pulse" />
              </div>
              <div>
                <DialogTitle className="text-lg font-black text-white flex items-center gap-2">
                  Push Notification Broadcast Hub
                </DialogTitle>
                <DialogDescription className="text-xs text-white/60">
                  Instant real-time push dispatcher for all installed devices & athletes
                </DialogDescription>
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={fetchStats}
              disabled={loadingStats}
              className="text-white/60 hover:text-white hover:bg-white/10 h-8 px-2"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingStats ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </DialogHeader>

        {isAdminUser === false ? (
          <div className="my-6 p-6 rounded-2xl bg-red-500/10 border border-red-500/20 text-center">
            <AlertCircle className="w-10 h-10 text-red-400 mx-auto mb-3" />
            <h4 className="text-base font-extrabold text-white mb-1">Access Restricted</h4>
            <p className="text-xs text-white/60 max-w-sm mx-auto">
              This Broadcast Hub is strictly restricted to the authorized SmartFit AI Administrator ({ADMIN_EMAILS[0]}).
            </p>
          </div>
        ) : (
          <>
            {/* Device Enrollment Bar */}
            <div className="my-3 flex items-center justify-between p-3 rounded-xl border border-white/10 bg-white/[0.03]">
              <div className="flex items-center gap-2 text-xs">
                {deviceEnrolled ? (
                  <>
                    <span className="w-2.5 h-2.5 rounded-full bg-[#00FF9C] shadow-[0_0_8px_#00FF9C] animate-pulse" />
                    <span className="text-white/90 font-medium">This device is active and enrolled for notifications</span>
                  </>
                ) : (
                  <>
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_8px_#fbbf24]" />
                    <span className="text-white/70">This device is not yet enrolled to receive pushes</span>
                  </>
                )}
              </div>
              {!deviceEnrolled && (
                <Button
                  size="sm"
                  type="button"
                  onClick={handleEnrollDevice}
                  disabled={enrolling}
                  className="h-8 text-xs bg-[#00FF9C] hover:bg-[#00e58a] text-black font-extrabold px-3 cursor-pointer shadow-[0_0_15px_rgba(0,255,156,0.3)]"
                >
                  {enrolling ? "Enrolling…" : "Enroll This Device"}
                </Button>
              )}
            </div>

            {/* Live Counters */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 my-4">
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <div className="flex items-center gap-1.5 text-xs text-white/60 mb-1">
                  <Smartphone className="w-3.5 h-3.5 text-[#00FF9C]" />
                  <span>Installed Devices</span>
                </div>
                <div className="text-2xl font-black text-[#00FF9C]">
                  {loadingStats ? "…" : stats.totalSubscribers}
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <div className="flex items-center gap-1.5 text-xs text-white/60 mb-1">
                  <Users className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Active Subscriptions</span>
                </div>
                <div className="text-2xl font-black text-white">
                  {loadingStats ? "…" : stats.activeSubscribers}
                </div>
              </div>

              <div className="col-span-2 sm:col-span-1 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <div className="flex items-center gap-1.5 text-xs text-white/60 mb-1">
                  <Layers className="w-3.5 h-3.5 text-sky-400" />
                  <span>DB Status</span>
                </div>
                <div className="flex items-center gap-1.5 mt-1">
                  {stats.tableReady ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#00FF9C]/20 text-[#00FF9C] border border-[#00FF9C]/40">
                      <CheckCircle2 className="w-3 h-3" /> Ready
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                      <AlertCircle className="w-3 h-3" /> Needs Migration
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Presets */}
            <div className="mb-4">
              <label className="text-xs font-bold text-white/70 block mb-2 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#00FF9C]" />
                Quick Templates
              </label>
              <div className="flex flex-wrap gap-2">
                {PRESET_TEMPLATES.map((tmpl) => (
                  <button
                    key={tmpl.label}
                    type="button"
                    onClick={() => handleApplyTemplate(tmpl)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] hover:border-[#00FF9C]/50 transition-colors text-white/80 hover:text-white cursor-pointer"
                  >
                    {tmpl.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Message Editor */}
            <div className="space-y-3 mb-5">
              <div>
                <label className="text-xs font-semibold text-white/70 block mb-1">Notification Title</label>
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. 🔥 SmartFit AI · Today's Workout Split is Primed!"
                  className="bg-black/40 border-white/15 text-white text-xs h-10 focus-visible:ring-[#00FF9C]"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-white/70 block mb-1">Message Body</label>
                <Textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Write an inspiring, guilt-free notification to get users back into the app..."
                  rows={3}
                  className="bg-black/40 border-white/15 text-white text-xs focus-visible:ring-[#00FF9C] resize-none"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-white/70 block mb-1">Target Deep Link / Destination</label>
                <Input
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                  placeholder="/app/today or /dashboard"
                  className="bg-black/40 border-white/15 text-white text-xs h-9 focus-visible:ring-[#00FF9C]"
                />
              </div>
            </div>

            {/* Last Dispatch Result Log */}
            {lastDispatchResult && (
              <div className="mb-5 p-3.5 rounded-xl border border-white/15 bg-white/[0.02]">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    {lastDispatchResult.success ? (
                      <CheckCircle2 className="w-4 h-4 text-[#00FF9C]" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-red-400" />
                    )}
                    Delivery Report
                  </span>
                  <span className="text-[10px] text-white/50">
                    {new Date(lastDispatchResult.timestamp || Date.now()).toLocaleTimeString()}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[#00FF9C]">
                    <div className="font-extrabold text-sm">{lastDispatchResult.sentCount ?? 0}</div>
                    <div className="text-[10px] opacity-80">Delivered</div>
                  </div>
                  <div className="p-2 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400">
                    <div className="font-extrabold text-sm">{lastDispatchResult.failedCount ?? 0}</div>
                    <div className="text-[10px] opacity-80">Failed</div>
                  </div>
                  <div className="p-2 rounded-lg bg-white/5 border border-white/10 text-white/70">
                    <div className="font-extrabold text-sm">{lastDispatchResult.expiredPruned ?? 0}</div>
                    <div className="text-[10px] opacity-80">Pruned</div>
                  </div>
                </div>
                {lastDispatchResult.error && (
                  <p className="mt-2 text-[11px] text-red-400 break-words">{lastDispatchResult.error}</p>
                )}
              </div>
            )}

            {/* Actions */}
            <div className="flex flex-col sm:flex-row gap-2.5">
              <Button
                type="button"
                onClick={handleBroadcast}
                disabled={sending || !title.trim() || !message.trim()}
                className="flex-1 h-11 bg-[#00FF9C] hover:bg-[#00e58a] text-black font-extrabold text-xs shadow-[0_0_20px_rgba(0,255,156,0.3)] cursor-pointer flex items-center justify-center gap-2"
              >
                {sending ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span>{sending ? "Blasting Notifications…" : "🚀 Send to All Users Now"}</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={handleTriggerDailyCron}
                disabled={cronRunning}
                className="border-white/20 bg-white/5 hover:bg-white/10 text-white text-xs h-11 cursor-pointer flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${cronRunning ? "animate-spin" : ""}`} />
                <span>Test Auto-Cron</span>
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
