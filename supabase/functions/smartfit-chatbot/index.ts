import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { clientIp, DAY, withinLimit, withinUserLimits } from "../_shared/rate-limit.ts";
import { UPGRADE_REQUIRED, useFreeAllowance } from "../_shared/plan-limits.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const MAX_TEXT = 2000;

type ChatAccess = { refund: () => Promise<void> } | { status: number; error: string; code?: string };

// Visitors may chat without an account, up to the same daily number as the free plan.
async function checkChatAccess(req: Request): Promise<ChatAccess> {
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } }
  );
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer /i, "");
  const { data } = await supabase.auth.getUser(token);

  if (data?.user) {
    if (!(await withinUserLimits(supabase, "chat", data.user.id, 60, 200))) {
      return { status: 429, error: "You have reached the chat limit for now. Please try again later." };
    }
    const freeUse = await useFreeAllowance(supabase, "chat", data.user.id);
    return freeUse.allowed
      ? { refund: freeUse.refund }
      : { status: 403, error: freeUse.message, code: UPGRADE_REQUIRED };
  }

  const guestAllowed =
    (await withinLimit(supabase, `chat:ip:${clientIp(req)}`, 20, DAY)) &&
    (await withinLimit(supabase, "chat:guests", 1000, DAY));
  return guestAllowed
    ? { refund: async () => {} }
    : { status: 429, error: "You have reached today's visitor chat limit. Sign in to keep chatting." };
}

// Keep each value short, so the context cannot be used to send huge prompts.
function trimContext(context: unknown): Record<string, any> | undefined {
  if (!context || typeof context !== "object") return undefined;
  return Object.fromEntries(
    Object.entries(context).slice(0, 20).map(([key, value]) => [
      key,
      typeof value === "number" || typeof value === "boolean" ? value : String(value ?? "").slice(0, 200),
    ])
  );
}

const buildSystemPrompt = (userContext?: Record<string, any>) => {
  let contextBlock = "";
  if (userContext && userContext.isAuthenticated) {
    contextBlock = `
CURRENT LOGGED-IN ATHLETE PROFILE & STATS:
- Athlete Name: ${userContext.name || "Athlete"}
- Current Fitness Goal: ${userContext.goal || "Custom Transformation"}
- Daily Calorie Target: ${userContext.dailyCalories ? `${userContext.dailyCalories} kcal` : "Calibrated dynamically"}
- Daily Protein Target: ${userContext.proteinTarget ? `${userContext.proteinTarget}g` : "Calibrated dynamically"}
- Weekly Training Schedule: ${userContext.scheduleDays ? `${userContext.scheduleDays} days/week` : "Flexible"}
- Workouts Completed This Week: ${userContext.completedWorkoutsThisWeek ?? 0}
- Active Streak: ${userContext.streak ?? 0} Day(s)
- Athlete Gamification Level: Level ${userContext.level ?? 1} (${userContext.xp ?? 0} XP)
- Today's Scheduled Workout: ${userContext.todayWorkout || "Custom Split"}
- Active Plan Initialized: ${userContext.hasActivePlan ? "Yes" : "No"}

IMPORTANT PERSONALIZATION RULES:
1. When the athlete asks "What is my last week progress?" or "How am I doing?", reference their actual stats above (e.g. Completed ${userContext.completedWorkoutsThisWeek ?? 0} sessions, Streak of ${userContext.streak ?? 0} day, Level ${userContext.level ?? 1}, calorie target ${userContext.dailyCalories} kcal). Provide specific feedback on their consistency and recovery.
2. When the athlete asks about their nutrition, cite their exact calibrated calories (${userContext.dailyCalories} kcal) and protein target (${userContext.proteinTarget}g).
3. If they ask about today's workout, refer to "${userContext.todayWorkout}".
`;
  } else {
    contextBlock = `
CURRENT ATHLETE: Guest / Exploring user (Not yet logged in or calibrated).
- If they ask about generating a plan or their progress, explain that they can generate an AI-tailored plan in 60 seconds through the 5-step SmartFit assessment at /onboarding/basics.
`;
  }

  return `You are SmartFit AI, the official AI Fitness Coach & Intelligent Training System for SmartFit AI.
You are enthusiastic, authoritative, highly structured, and knowledgeable about all SmartFit AI platform capabilities.

${contextBlock}

ABOUT SMARTFIT AI PLATFORM (WHAT WE ARE & HOW TO USE):
1. WHAT IS SMARTFIT AI?
   - SmartFit AI is a next-generation cyber-athletic personal training platform combining real-time computer vision, 3D biomolecular biomechanics, and personalized exercise/nutrition programming.
   - Core Features:
     • MoveNet AI Pose Engine (/ai-trainer): Real-time 60 FPS skeletal keypoint detection via camera for live rep counting and form flaw alerts.
     • 3D Animated Trainer (/3d-trainer): 15 interactive 3D exercise video demonstrations with angle guidance and voice coaching (camera-free).
     • Smart Workout Generator (/ai-workout): Tailors gym and home splits based on equipment, body metrics, and training frequency.
     • Dynamic Macro Engine (/nutrition): Calculates exact Mifflin-St Jeor TDEE, macro split, and hydration needs.
     • Athlete Dashboard (/dashboard): Daily workout schedule, streak tracking, water logging, and gym check-ins.
     • Progress & Gamification (/app/progress): XP, level ups, streak milestones, and workout history.

2. HOW TO GENERATE PLANS:
   - Step 1: Open the onboarding assessment at /onboarding/basics.
   - Step 2: Choose biological sex and primary goal (Fat Loss, Muscle Building, Athletic Conditioning, or Strength).
   - Step 3: Select weekly commitment (3, 4, 5, or 6 days per week).
   - Step 4: Enter body metrics (age, height, weight) for Mifflin-St Jeor basal metabolic calibration.
   - Step 5: Receive a personalized 7-day periodized split with daily calorie and protein targets (/onboarding/first-week).

CRITICAL STYLE RULES:
1. STRICTLY NO EMOJIS: Do NOT output any emojis under any circumstances. Keep responses completely clean of all emojis.
2. HIGHLY STRUCTURED: Always organize responses with bold markdown headers (## and ###) and numbered or bulleted lists. Never output dense walls of text.
3. CONCISE & ACTIONABLE: Provide direct, professional answers with app navigation tips where appropriate.`;
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { message, conversationHistory, userContext } = await req.json();
    const GROQ_API_KEY = Deno.env.get("GROQ_API_KEY");

    if (!GROQ_API_KEY) {
      console.error("GROQ_API_KEY is not configured");
      return new Response(
        JSON.stringify({ error: "AI service not configured. Please add GROQ_API_KEY to secrets." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const access = await checkChatAccess(req);
    if ("error" in access) {
      return new Response(
        JSON.stringify({ error: access.error, code: access.code }),
        { status: access.status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const systemPrompt = buildSystemPrompt(trimContext(userContext));
    const messages = [{ role: "system", content: systemPrompt }];

    if (conversationHistory && Array.isArray(conversationHistory)) {
      for (const msg of conversationHistory.slice(-10)) {
        messages.push({
          role: msg.role === "user" ? "user" : "assistant",
          content: String(msg.content ?? "").slice(0, MAX_TEXT),
        });
      }
    }

    messages.push({ role: "user", content: String(message || "Hello").slice(0, MAX_TEXT) });

    // Query Groq models dynamically so we always use an active model for this key
    let selectedModel = Deno.env.get("GROQ_MODEL") || "llama-3.3-70b-versatile";
    try {
      const modelsRes = await fetch("https://api.groq.com/openai/v1/models", {
        headers: { Authorization: `Bearer ${GROQ_API_KEY}` },
      });
      if (modelsRes.ok) {
        const modelsJson = await modelsRes.json();
        const availableModels: string[] = (modelsJson.data || []).map((m: { id: string }) => m.id);
        if (availableModels.length > 0 && !availableModels.includes(selectedModel)) {
          const preferred =
            availableModels.find((id) => id.includes("llama-3.3") || id.includes("llama3") || id.includes("70b")) ||
            availableModels.find((id) => (id.includes("llama") || id.includes("mixtral") || id.includes("qwen") || id.includes("gpt")) && !id.includes("guard") && !id.includes("whisper")) ||
            availableModels.find((id) => !id.includes("whisper") && !id.includes("guard")) ||
            availableModels[0];
          if (preferred) {
            console.log(`Auto-selected model from ${selectedModel} to ${preferred}`);
            selectedModel = preferred;
          }
        }
      }
    } catch (e) {
      console.warn("Could not query Groq models list:", e);
    }

    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: selectedModel,
        messages,
        stream: true,
        max_tokens: 650,
        temperature: 0.7,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("AI gateway error:", response.status, errorText);
      await access.refund();

      // Graceful fallback instead of returning a raw 500 error that breaks the client UI
      const fallbackReply = `## SmartFit AI Training System

I am your SmartFit AI Coach. I can help guide your workouts, posture, and nutrition.

### Quick Actions
- **Custom Split:** Start the 5-step fitness assessment to build your periodized split.
- **Form Tracking:** Launch the AI Pose Detection camera in the AI Trainer tab for live rep counts.
- **Nutrition:** Calculate your daily calorie and protein targets tailored to your goals.

What would you like to work on next?`;

      const sseData = `data: ${JSON.stringify({
        choices: [{ delta: { content: fallbackReply } }],
      })}\n\ndata: [DONE]\n\n`;

      return new Response(sseData, {
        headers: { ...corsHeaders, "Content-Type": "text/event-stream" },
      });
    }

    return new Response(response.body, {
      headers: { ...corsHeaders, "Content-Type": "text/event-stream" },
    });
  } catch (error) {
    console.error("Error in smartfit-chatbot:", error);
    return new Response(
      JSON.stringify({ error: "Something went wrong. Please try again." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
