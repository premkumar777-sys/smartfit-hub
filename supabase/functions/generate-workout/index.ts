// SmartFit AI Hub - AI Workout Generator Edge Function
// Uses Lovable AI Gateway (auto-provisioned, no API key required)

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { withinUserLimits } from "../_shared/rate-limit.ts";
import { UPGRADE_REQUIRED, useFreeAllowance } from "../_shared/plan-limits.ts";

const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Set once a free use has been counted, so a failed request can give it back
interface Usage {
  refund?: () => Promise<void>;
}

serve(async (req) => {
  const usage: Usage = {};
  const response = await handleRequest(req, usage);
  if (!response.ok) await usage.refund?.();
  return response;
});

async function handleRequest(req: Request, usage: Usage): Promise<Response> {
    // Handle CORS preflight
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
        if (!(await withinUserLimits(limiter, "workout", user.id, 10, 30))) {
            return new Response(
                JSON.stringify({ error: "You have reached the workout plan limit for now. Please try again later." }),
                { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
        }

        const freeUse = await useFreeAllowance(limiter, "workoutPlan", user.id);
        if (!freeUse.allowed) {
            return new Response(
                JSON.stringify({ error: freeUse.message, code: UPGRADE_REQUIRED }),
                { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
        }
        usage.refund = freeUse.refund;

        const { age, weight, height, bmi, goal, customPrompt } = await req.json();

        // Get Groq API key
        let GROQ_API_KEY = Deno.env.get("GROQ_API_KEY") || "";

        if (!GROQ_API_KEY) {
            console.log("GROQ_API_KEY environment variable not found, trying user profile fallback...");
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
            console.error("GROQ_API_KEY is not configured");
            return new Response(
                JSON.stringify({ error: "AI service not configured. Please add your Groq API key in Settings or .env" }),
                { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
        }

        // Support custom prompts for chatbot mode
        let prompt: string;
        let systemMessage: string;

        // Check for chat mode (customPrompt is set and is a non-empty string)
        const isChatMode = typeof customPrompt === 'string' && customPrompt.trim().length > 0;

        if (isChatMode) {
            // Chat mode - use custom prompt directly with conversational AI
            prompt = customPrompt.slice(0, 4000);
            systemMessage = `You are SmartFit AI, a friendly and knowledgeable fitness coach. You're like a supportive gym buddy who happens to be an expert.

Your personality:
- Be warm, friendly, and encouraging - respond to greetings naturally ("Hey! Great to hear from you!" etc.)
- Use casual, conversational language with occasional emojis 💪
- Give concise, helpful answers (2-3 paragraphs max)
- Be motivating and positive
- Use bullet points for lists when helpful

Your expertise:
- Workout techniques and exercises
- Nutrition and meal planning  
- Fitness motivation and mindset
- Recovery and rest
- Form guidance

Important: You can chat about anything fitness-related, answer greetings, and have natural conversations. You're not just a workout generator - you're a helpful fitness friend!`;
            console.log("Processing chat message");
        } else {
            // Workout generation mode
            console.log("Generating workout plan for:", { age, weight, height, bmi, goal });
            systemMessage = "You are an expert fitness trainer who creates personalized workout plans.";
            prompt = `You are an expert fitness trainer. Create a personalized, safe, and effective workout plan.

User Profile:
- Age: ${age} years
- Weight: ${weight} kg
- Height: ${height} cm
- BMI: ${bmi}
- Fitness Goal: ${goal}

Create a comprehensive weekly workout plan that includes:
1. Brief fitness assessment based on BMI and goals
2. Weekly schedule (which days, which exercises)
3. Sets, reps, and rest periods for each exercise
4. Safety tips and progression advice
5. Expected timeline for results

Format the plan clearly with markdown headings and bullet points.
Keep it practical, achievable, and motivating.`;
        }

        // Query Groq models dynamically to use an active model for this key
        let selectedModel = Deno.env.get("GROQ_MODEL") || "llama-3.1-8b-instant";
        let availableModels: string[] = [];

        try {
            const modelsRes = await fetch("https://api.groq.com/openai/v1/models", {
                headers: { "Authorization": `Bearer ${GROQ_API_KEY}` }
            });
            if (modelsRes.ok) {
                const modelsJson = await modelsRes.json();
                availableModels = (modelsJson.data || []).map((m: any) => m.id);
                console.log("Available Groq models:", availableModels);
                
                const candidates = [
                    "llama-3.3-70b-versatile",
                    "llama-3.1-70b-versatile",
                    "llama-3.1-8b-instant",
                    "llama3-70b-8192",
                    "mixtral-8x7b-32768"
                ];

                const match = candidates.find((c) => availableModels.includes(c));
                if (match) {
                    selectedModel = match;
                } else if (availableModels.length > 0) {
                    selectedModel = availableModels.find((id: string) => !id.includes("whisper") && !id.includes("guard")) || availableModels[0];
                }
            }
        } catch (e) {
            console.warn("Could not query Groq models list:", e);
        }

        // Call Groq API
        let response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${GROQ_API_KEY}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                model: selectedModel,
                messages: [
                    { role: "system", content: systemMessage },
                    { role: "user", content: prompt }
                ],
            }),
        });

        if (!response.ok && selectedModel !== "llama-3.1-8b-instant") {
            console.warn(`Model ${selectedModel} failed with ${response.status}, retrying with llama-3.1-8b-instant`);
            response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${GROQ_API_KEY}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    model: "llama-3.1-8b-instant",
                    messages: [
                        { role: "system", content: systemMessage },
                        { role: "user", content: prompt }
                    ],
                }),
            });
        }

        if (!response.ok) {
            const errorText = await response.text();
            console.error("Groq error:", response.status, errorText);

            // A general plan while Groq is down. It is not personal, so it is not counted.
            await usage.refund?.();
            const fallbackPlan = `## Personalized Periodized Training Program

### Phase 1: Foundation & Hypertrophy
- **Frequency:** 4 Days / Week (Upper / Lower Split)
- **Goal Focus:** Progressive Overload & Biomechanical Stability

### Day 1: Upper Body Strength
- Barbell Bench Press: 3 sets x 8-10 reps (Rest 90s)
- Bent-Over Dumbbell Rows: 3 sets x 10-12 reps (Rest 60s)
- Overhead Dumbbell Press: 3 sets x 10 reps (Rest 60s)
- Incline Dumbbell Curls: 3 sets x 12 reps
- Overhead Triceps Extensions: 3 sets x 12 reps

### Day 2: Lower Body Power
- Barbell Back Squats: 4 sets x 8 reps (Rest 120s)
- Romanian Deadlifts: 3 sets x 10 reps (Rest 90s)
- Walking Dumbbell Lunges: 3 sets x 12 reps / leg
- Standing Calf Raises: 4 sets x 15 reps

### Progressive Guidance
Increase weight by 2.5% once all target repetitions are completed with clean posture. Track your form using our AI Pose Camera.`;

            return new Response(
                JSON.stringify({ workoutPlan: fallbackPlan }),
                { headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
        }

        const data = await response.json();
        const workoutPlan = data.choices?.[0]?.message?.content;

        if (!workoutPlan) {
            console.error("No workout plan in response:", data);
            return new Response(
                JSON.stringify({ error: "No workout plan generated. Please try again." }),
                { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
        }

        console.log("Successfully generated workout plan");

        return new Response(
            JSON.stringify({ workoutPlan }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
    } catch (error) {
        console.error("Error in generate-workout function:", error);
        return new Response(
            JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error occurred" }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
    }
}
