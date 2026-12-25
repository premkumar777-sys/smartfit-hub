// Starts an Instamojo checkout for the signed-in user, and confirms it when they return.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { instamojoApi, PAID_PLANS } from "../_shared/instamojo.ts";
import { HOUR, withinLimit } from "../_shared/rate-limit.ts";
import { recordPayment } from "../_shared/record-payment.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

// Customers must return to the address they are signed in on.
const SITE_ORIGINS = ["https://smartfitai.in", "https://www.smartfitai.in"];

function respond(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return respond({ error: "Method not allowed." }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabase = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });

    const token = (req.headers.get("Authorization") || "").replace(/^Bearer /i, "");
    const { data } = await supabase.auth.getUser(token);
    const user = data?.user;
    if (!user?.email) return respond({ error: "Please sign in to continue." }, 401);

    const body = await req.json().catch(() => ({}));

    if (body.action === "create") {
      const plan = Object.hasOwn(PAID_PLANS, body.plan) ? PAID_PLANS[body.plan] : null;
      if (!plan) return respond({ error: "Unknown plan." }, 400);
      if (!(await withinLimit(supabase, `checkout:${user.id}`, 10, HOUR))) {
        return respond({ error: "Too many checkouts started. Please try again in an hour." }, 429);
      }

      const origin = req.headers.get("Origin") || "";
      const site = SITE_ORIGINS.includes(origin) ? origin : SITE_ORIGINS[0];
      const { payment_request: request } = await instamojoApi("payment-requests/", {
        purpose: `SmartFit Pro ${plan.days} days`,
        amount: plan.amount.toFixed(2),
        email: user.email,
        redirect_url: `${site}/payment-success`,
        webhook: `${supabaseUrl}/functions/v1/instamojo-webhook`,
        allow_repeated_payments: "False",
        send_email: "False",
        send_sms: "False",
      });

      // Saved before the customer sees the payment page, so every payment has an owner
      const { error } = await supabase.from("payment_orders").insert({
        payment_request_id: request.id,
        user_id: user.id,
        plan_id: body.plan,
        amount: plan.amount,
        duration_days: plan.days,
        billing_cycle: plan.billingCycle,
      });
      if (error) throw error;

      return respond({ url: request.longurl });
    }

    if (body.action === "confirm") {
      const requestId = String(body.paymentRequestId || "");
      const paymentId = String(body.paymentId || "");
      if (!/^[\w-]{1,64}$/.test(requestId) || !/^[\w-]{1,64}$/.test(paymentId)) {
        return respond({ error: "Invalid payment reference." }, 400);
      }

      const { data: order, error } = await supabase
        .from("payment_orders")
        .select("payment_request_id")
        .eq("payment_request_id", requestId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (error) throw error;
      if (!order) return respond({ error: "This payment belongs to a different account." }, 404);

      // Never trust the address bar: ask Instamojo what happened
      const { payment_request: request } = await instamojoApi(`payment-requests/${requestId}/${paymentId}/`);
      const payment = request?.payment;
      if (payment?.payment_id !== paymentId || payment.status !== "Credit") {
        return respond({ status: payment?.status === "Failed" ? "failed" : "pending" });
      }

      const result = await recordPayment(supabase, {
        paymentId,
        paymentRequestId: requestId,
        buyerEmail: payment.buyer_email || user.email,
        amount: Number(payment.amount),
        purpose: request.purpose || null,
      });
      const outcome = result.status === "duplicate" ? result.original_status : result.status;
      return respond(
        outcome === "activated"
          ? { status: "active", currentPeriodEnd: result.current_period_end }
          : { status: "review" }
      );
    }

    return respond({ error: "Unknown action." }, 400);
  } catch (error) {
    console.error("[instamojo-checkout] Error:", error);
    return respond({ error: "The payment service is not responding. Please try again in a moment." }, 500);
  }
});
