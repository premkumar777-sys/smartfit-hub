import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { withinUserLimits } from "../_shared/rate-limit.ts";
import { UPGRADE_REQUIRED, useFreeAllowance } from "../_shared/plan-limits.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const systemMessage = `You are SmartFit AI, a highly professional and structured fitness coach.

CRITICAL ROLE & STYLE RULES:
1. STRICTLY NO EMOJIS: Do NOT output any emojis under any circumstances. Keep responses completely clean of all emojis.
2. HIGHLY STRUCTURED: Always organize your advice using bold markdown headings (e.g. ## Heading, ### Subheading) and clean bulleted/numbered lists. Never write big blocks of dense text. Break details down step-by-step.
3. CONCISE: Keep responses short, direct, and structured (2-3 short, clean sections max).

Your expertise:
- Workout techniques and exercises
- Nutrition and meal planning
- Fitness motivation and mindset
- Recovery and rest
- Form guidance

CRITICAL REMINDER: DO NOT USE EMOJIS. OUTPUT HIGHLY STRUCTURED MARKDOWN LISTS AND HEADINGS.`;

// Graceful fallback response if third-party LLM providers are down/unavailable
function createFallbackResponse(promptText: string) {
  const fallbackMessage = `## SmartFit AI Coach

I am your personal AI training coach. I can help you optimize your training, master your exercise form, and calibrate your daily nutrition.

### Recommended Next Steps
- **Workout Routine:** Ask me to generate a personalized Push/Pull/Legs or Upper/Lower split.
- **Form Analysis:** Open our AI Pose Detection camera for live real-time rep counting and posture feedback.
- **Macro Calculation:** Ask me to calculate your daily protein and calorie targets based on your goals.

How can I assist your fitness journey today?`;

  const sseData = `data: ${JSON.stringify({
    choices: [{ delta: { content: fallbackMessage } }],
  })}\n\ndata: [DONE]\n\n`;

  return new Response(sseData, {
    headers: { ...corsHeaders, "Content-Type": "text/event-stream" },
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: "Missing authorization header" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Initialize Supabase Client
    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      { 
        global: { headers: { Authorization: authHeader } },
        auth: { persistSession: false } 
      }
    );

    // Get user from token
    const { data: { user }, error: userError } = await supabaseClient.auth.getUser();

    if (userError || !user) {
      console.error("Auth error:", userError);
      return new Response(
        JSON.stringify({ error: "Invalid token or user not found" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const limiter = createClient(
        Deno.env.get("SUPABASE_URL") ?? "",
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
        { auth: { persistSession: false } }
    );
    if (!(await withinUserLimits(limiter, "coach", user.id, 60, 200))) {
        return new Response(
            JSON.stringify({ error: "You have reached the chat limit for now. Please try again later." }),
            { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
    }

    const freeUse = await useFreeAllowance(limiter, "chat", user.id);
    if (!freeUse.allowed) {
      return new Response(
        JSON.stringify({ error: freeUse.message, code: UPGRADE_REQUIRED }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { message, conversationHistory } = await req.json();
    let GROQ_API_KEY = Deno.env.get("GROQ_API_KEY") || "";

    if (!GROQ_API_KEY) {
      const { data: profile } = await supabaseClient
        .from("profiles")
        .select("preferences")
        .eq("id", user.id)
        .single();
      
      GROQ_API_KEY = (profile?.preferences as any)?.groq_api_key || "";
    }

    if (GROQ_API_KEY) {
      GROQ_API_KEY = GROQ_API_KEY.replace(/^["']|["']$/g, '').trim();
    }

    if (!GROQ_API_KEY) {
      console.warn("GROQ_API_KEY not set, using graceful coach response");
      return createFallbackResponse(message);
    }

    const messages = [{ role: "system", content: systemMessage }];

    if (conversationHistory && Array.isArray(conversationHistory)) {
      for (const msg of conversationHistory.slice(-6)) {
        messages.push({
          role: msg.role === "user" ? "user" : "assistant",
          content: String(msg.content ?? "").slice(0, 4000),
        });
      }
    }

    messages.push({ role: "user", content: String(message || "Hi").slice(0, 4000) });

    // Dynamic model discovery from Groq so we never request a non-existent model
    let selectedModel = Deno.env.get("GROQ_MODEL") || "llama-3.1-8b-instant";
    try {
      const modelsRes = await fetch("https://api.groq.com/openai/v1/models", {
        headers: { Authorization: `Bearer ${GROQ_API_KEY}` },
      });
      if (modelsRes.ok) {
        const modelsJson = await modelsRes.json();
        const availableModels: string[] = (modelsJson.data || []).map((m: { id: string }) => m.id);
        
        // Priority list of rock-solid models
        const candidates = [
          "llama-3.3-70b-versatile",
          "llama-3.1-70b-versatile",
          "llama-3.1-8b-instant",
          "llama3-70b-8192",
          "llama3-8b-8192",
          "mixtral-8x7b-32768"
        ];

        const match = candidates.find((c) => availableModels.includes(c));
        if (match) {
          selectedModel = match;
        } else if (availableModels.length > 0) {
          selectedModel = availableModels.find((id) => !id.includes("whisper") && !id.includes("guard")) || availableModels[0];
        }
      }
    } catch (e) {
      console.warn("Could not query Groq models dynamically, falling back to default:", e);
    }

    let response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: selectedModel,
        messages,
        stream: true,
      }),
    });

    // If initial attempt failed with 404 model not found, retry with ultra-reliable llama-3.1-8b-instant
    if (!response.ok && response.status === 404 && selectedModel !== "llama-3.1-8b-instant") {
      console.warn(`Model ${selectedModel} failed with 404, retrying with llama-3.1-8b-instant`);
      response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${GROQ_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "llama-3.1-8b-instant",
          messages,
          stream: true,
        }),
      });
    }

    if (!response.ok) {
      const errorText = await response.text();
      console.error("AI gateway error:", response.status, errorText);
      await freeUse.refund();
      // Graceful fallback: return helpful structured guidance instead of crashing the UI
      return createFallbackResponse(message);
    }

    return new Response(response.body, {
      headers: { ...corsHeaders, "Content-Type": "text/event-stream" },
    });
  } catch (error) {
    console.error("Error in ai-chat:", error);
    return createFallbackResponse("");
  }
});
