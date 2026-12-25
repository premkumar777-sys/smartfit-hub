import { paymentSuccessTemplate, sendEmail, subscriptionConfirmationTemplate } from "./email.ts";
import { planForAmount } from "./instamojo.ts";

export interface CreditedPayment {
  paymentId: string;
  paymentRequestId: string | null;
  buyerEmail: string;
  amount: number;
  purpose: string | null;
}

export interface PaymentResult {
  status: "activated" | "duplicate" | "unmatched_user" | "unknown_amount";
  original_status?: string;
  user_id?: string;
  subscription_id?: string;
  current_period_end?: string | null;
}

// Records a payment that Instamojo has confirmed, and activates or extends Pro.
// The webhook and the customer's return can both report the same payment: only the
// first one counts and sends emails.
// deno-lint-ignore no-explicit-any
export async function recordPayment(supabase: any, payment: CreditedPayment): Promise<PaymentResult> {
  const { paymentId, paymentRequestId, buyerEmail, amount, purpose } = payment;
  const plan = planForAmount(amount);

  // One database transaction: record the payment and grant access, or neither.
  const { data: result, error } = await supabase.rpc("process_instamojo_payment", {
    p_payment_id: paymentId,
    p_buyer_email: buyerEmail,
    p_amount: amount,
    p_purpose: purpose,
    p_duration_days: plan?.days ?? null,
    p_billing_cycle: plan?.billingCycle ?? null,
    p_payment_request_id: paymentRequestId,
  });
  if (error) throw error;

  if (result.status !== "activated") {
    if (result.status !== "duplicate") {
      // Kept in instamojo_payments for someone to resolve by hand.
      console.error("Payment needs manual review:", { paymentId, reason: result.status });
    }
    return result;
  }

  // The payment is committed, so nothing below may fail the request.
  try {
    const { error: paymentError } = await supabase.from("payments").insert({
      user_id: result.user_id,
      subscription_id: result.subscription_id,
      stripe_payment_intent_id: paymentId,
      amount: Math.round(amount * 100), // in paise
      currency: "inr",
      status: "succeeded",
      description: purpose || "Instamojo Plan Subscription Payment",
    });
    if (paymentError) console.error("Error inserting payment log:", paymentError);

    const formattedAmount = `₹${amount.toFixed(2)}`;
    const renewalDate =
      new Date(result.current_period_end).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST";
    const invoiceUrl = `${Deno.env.get("NEXT_PUBLIC_SITE_URL") || "https://smartfitai.in"}/app/profile`;

    await sendEmail({
      to: buyerEmail,
      subject: "🎉 Subscription Confirmed! Welcome to SmartFit AI Premium",
      html: subscriptionConfirmationTemplate("Premium", formattedAmount, paymentId, renewalDate, invoiceUrl),
      type: "subscription_confirmation",
    });
    await sendEmail({
      to: buyerEmail,
      subject: "✔️ Payment Successful Receipt - SmartFit AI",
      html: paymentSuccessTemplate(formattedAmount, "Premium", paymentId, invoiceUrl),
      type: "payment_success",
    });
  } catch (followUpError) {
    console.error("Payment processed, but follow-up failed:", followUpError);
  }

  return result;
}
