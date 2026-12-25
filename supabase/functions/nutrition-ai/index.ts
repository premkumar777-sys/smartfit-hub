import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { withinUserLimits } from "../_shared/rate-limit.ts";
import { UPGRADE_REQUIRED, useFreeAllowance } from "../_shared/plan-limits.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};
const imageBucket = "nutrition-images";
const responseHeaders = { ...corsHeaders, "Content-Type": "application/json" };

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") || "";

type FoodItem = {
  name: string;
  weight_grams: number;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  fiber: number | null;
  sugar: number | null;
  sodium_mg: number | null;
  source: "image" | "user";
};

function respond(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

function round(value: number, precision = 1): number {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

// Download image from Supabase storage and return mimeType and raw base64 data
async function getImageData(client: ReturnType<typeof createClient>, userId: string, imagePath: unknown) {
  if (
    typeof imagePath !== "string" ||
    !imagePath.startsWith(`${userId}/`) ||
    imagePath.includes("..") ||
    imagePath.includes("\\")
  ) {
    throw new Error("Invalid meal image reference.");
  }

  let { data: image, error } = await client.storage.from(imageBucket).download(imagePath);

  // Fallback to service role if user client hits storage RLS quirks
  if (error || !image) {
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    if (serviceRoleKey && supabaseUrl) {
      const adminClient = createClient(supabaseUrl, serviceRoleKey);
      const adminRes = await adminClient.storage.from(imageBucket).download(imagePath);
      if (adminRes.data) {
        image = adminRes.data;
        error = null;
      }
    }
  }

  if (error || !image) throw new Error("The meal image could not be loaded. Please upload it again.");
  const bytes = new Uint8Array(await image.arrayBuffer());
  const mimeType = image.type || "image/jpeg";
  return { mimeType, base64: toBase64(bytes) };
}

// Call Google Gemini Multimodal API with strict JSON Schema output
async function callGeminiVision(
  imageData: { mimeType: string; base64: string },
  systemInstruction: string,
  userPrompt: string,
  responseSchema: Record<string, unknown>
) {
  const models = ["gemini-2.5-flash", "gemini-flash-latest"];
  let lastError = "";

  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemInstruction }],
          },
          contents: [
            {
              parts: [
                { text: userPrompt },
                {
                  inline_data: {
                    mime_type: imageData.mimeType,
                    data: imageData.base64,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.2,
            response_mime_type: "application/json",
            response_schema: responseSchema,
          },
        }),
      });

      if (res.ok) {
        const json = await res.json();
        const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (rawText) {
          return JSON.parse(rawText);
        }
      } else {
        lastError = await res.text();
        console.warn(`[nutrition-ai] Gemini model ${model} failed (${res.status}):`, lastError.slice(0, 300));
      }
    } catch (err: any) {
      lastError = err?.message || String(err);
      console.warn(`[nutrition-ai] Gemini call error for ${model}:`, err);
    }
  }

  throw new Error(`AI meal analysis is temporarily busy. Please try again in a moment. (${lastError.slice(0, 80)})`);
}

function calculateSummary(items: FoodItem[]) {
  const sum = (key: keyof FoodItem) => {
    const vals = items.map((i) => i[key]).filter((v): v is number => typeof v === "number");
    return vals.length ? round(vals.reduce((a, b) => a + b, 0)) : null;
  };

  return {
    calories: sum("calories") ?? 0,
    protein: sum("protein") ?? 0,
    carbs: sum("carbs") ?? 0,
    fats: sum("fats") ?? 0,
    fiber: sum("fiber"),
    sugar: sum("sugar"),
    sodium_mg: sum("sodium_mg"),
  };
}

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
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return respond({ error: "Method not allowed." }, 405);

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization) return respond({ error: "Sign in to analyze a meal." }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!supabaseUrl || !anonKey) {
      return respond({ error: "Meal analysis is not configured on the server." }, 500);
    }

    const client = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false },
    });
    const {
      data: { user },
      error: authError,
    } = await client.auth.getUser();
    if (authError || !user) return respond({ error: "Your session has expired. Please sign in again." }, 401);

    const body = await req.json().catch(() => ({}));
    const { type, imagePath } = body;

    if (!imagePath) return respond({ error: "No meal image provided." }, 400);
    if (type !== "analyze" && type !== "estimate-item") {
      return respond({ error: "Unsupported analysis request type." }, 400);
    }

    const limiter = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
      auth: { persistSession: false },
    });
    const feature = type === "analyze" ? "mealScan" : "mealItem";
    if (!(await withinUserLimits(limiter, feature, user.id, 20, 50))) {
      return respond({ error: "You have reached the meal scan limit for now. Please try again later." }, 429);
    }
    const freeUse = await useFreeAllowance(limiter, feature, user.id);
    if (!freeUse.allowed) return respond({ error: freeUse.message, code: UPGRADE_REQUIRED }, 403);
    usage.refund = freeUse.refund;

    const imageData = await getImageData(client, user.id, imagePath);

    // ACTION A: Re-estimate a single user-specified food item
    if (type === "estimate-item") {
      const name = String(body.name || "").trim().slice(0, 200);
      const grams = Number(body.weightGrams) || 0;
      if (!name || grams <= 0) return respond({ error: "Enter a valid food name and weight in grams." }, 400);

      const itemSchema = {
        type: "OBJECT",
        properties: {
          name: { type: "STRING" },
          weight_grams: { type: "NUMBER" },
          calories: { type: "NUMBER" },
          protein: { type: "NUMBER" },
          carbs: { type: "NUMBER" },
          fats: { type: "NUMBER" },
          fiber: { type: "NUMBER" },
          sugar: { type: "NUMBER" },
          sodium_mg: { type: "NUMBER" },
          notes: { type: "ARRAY", items: { type: "STRING" } },
        },
        required: ["name", "weight_grams", "calories", "protein", "carbs", "fats"],
      };

      const result = await callGeminiVision(
        imageData,
        "You are an expert sports nutritionist and culinary scientist. Estimate the nutritional content accurately for the specified food item and weight using visual clues from the photo.",
        `Estimate nutrition for "${name}" weighing exactly ${grams}g based on its appearance and cooking style in this meal photo.`,
        itemSchema
      );

      const item: FoodItem = {
        name: result.name || name,
        weight_grams: round(grams),
        calories: round(result.calories || 0),
        protein: round(result.protein || 0),
        carbs: round(result.carbs || 0),
        fats: round(result.fats || 0),
        fiber: result.fiber != null ? round(result.fiber) : null,
        sugar: result.sugar != null ? round(result.sugar) : null,
        sodium_mg: result.sodium_mg != null ? round(result.sodium_mg) : null,
        source: "user",
      };

      return respond({ item, notes: result.notes || [] });
    }

    // ACTION B: Analyze full meal photo

    const category = body.category || "Lunch";
    const requestedGrams = Number(body.totalWeightGrams) || null;
    const context = String(body.context || "").trim().slice(0, 1000);

    const fullMealSchema = {
      type: "OBJECT",
      properties: {
        status: { type: "STRING", enum: ["ok", "not_food", "unclear"] },
        reason: { type: "STRING" },
        mealName: { type: "STRING" },
        confidence: { type: "NUMBER" },
        totalWeightGrams: { type: "NUMBER" },
        items: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              name: { type: "STRING" },
              weight_grams: { type: "NUMBER" },
              calories: { type: "NUMBER" },
              protein: { type: "NUMBER" },
              carbs: { type: "NUMBER" },
              fats: { type: "NUMBER" },
              fiber: { type: "NUMBER" },
              sugar: { type: "NUMBER" },
              sodium_mg: { type: "NUMBER" },
            },
            required: ["name", "weight_grams", "calories", "protein", "carbs", "fats"],
          },
        },
        notes: { type: "ARRAY", items: { type: "STRING" } },
      },
      required: ["status", "mealName", "items"],
    };

    const systemPrompt = `You are SmartFit AI's world-class sports nutritionist and visual culinary AI.
Accurately identify all foods, ingredients, cooking styles (oil, ghee, grilled, boiled, fried), and portion weights in grams.
You have expert knowledge across South Asian / Indian cuisine (dal, roti, chapati, biryani, paneer, dosa, idli, sambar, poha, chicken curry) and global fitness staples.
If the photo depicts non-food objects (e.g. packaging, plastic, electronics, furniture, pets, empty tables), set status='not_food' with a friendly explanation in 'reason'.
If the photo is too dark or blurry to identify food, set status='unclear'.`;

    let userPrompt = `Analyze this meal photo for category "${category}".`;
    if (requestedGrams) {
      userPrompt += ` The user weighed the meal on a kitchen scale: total edible weight is exactly ${requestedGrams}g. Distribute the portions so they sum to ${requestedGrams}g.`;
    } else {
      userPrompt += ` The user did not use a scale. Visually estimate the realistic weight in grams of each item based on plate size and depth.`;
    }
    if (context) {
      userPrompt += ` User note: "${context}".`;
    }

    const result = await callGeminiVision(imageData, systemPrompt, userPrompt, fullMealSchema);

    if (result.status === "not_food") {
      return respond({ error: result.reason || "No edible food or drink detected. Please scan your actual meal!" }, 422);
    }
    if (result.status === "unclear") {
      return respond({ error: result.reason || "We couldn't identify the food clearly. Please take a clearer photo with good lighting." }, 422);
    }
    if (!result.items || result.items.length === 0) {
      return respond({ error: "No food items could be recognized in this photo. Please scan an edible meal." }, 422);
    }

    const items: FoodItem[] = result.items.map((it: any) => ({
      name: String(it.name || "Food Item").trim(),
      weight_grams: round(Number(it.weight_grams) || 50),
      calories: round(Number(it.calories) || 0),
      protein: round(Number(it.protein) || 0),
      carbs: round(Number(it.carbs) || 0),
      fats: round(Number(it.fats) || 0),
      fiber: it.fiber != null ? round(Number(it.fiber)) : null,
      sugar: it.sugar != null ? round(Number(it.sugar)) : null,
      sodium_mg: it.sodium_mg != null ? round(Number(it.sodium_mg)) : null,
      source: "image",
    }));

    const totalWeight = requestedGrams || round(items.reduce((acc, i) => acc + i.weight_grams, 0));
    const summary = calculateSummary(items);

    return respond({
      mealName: result.mealName || "Meal",
      category,
      totalWeightGrams: totalWeight,
      confidence: result.confidence != null ? Number(result.confidence) : 0.95,
      items,
      notes: Array.isArray(result.notes) ? result.notes.slice(0, 3) : [],
      summary,
    });
  } catch (error: any) {
    console.error("[nutrition-ai] Error:", error);
    return respond({ error: error?.message || "Nutrition analysis failed. Please try again." }, 500);
  }
}
