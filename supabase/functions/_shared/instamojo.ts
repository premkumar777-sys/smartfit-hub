// Pure helpers for the Instamojo webhook.

export interface PlanGrant {
  amount: number;
  days: number;
  billingCycle: "monthly" | "quarterly";
}

// Keep in step with PRO_PLANS in frontend/src/config/payments.ts.
export const PAID_PLANS: Record<string, PlanGrant> = {
  monthly_31: { amount: 699, days: 31, billingCycle: "monthly" },
  quarterly_90: { amount: 1279, days: 90, billingCycle: "quarterly" },
};

// A cheap, real payment for checking that everything works. Admins only.
export const ADMIN_TEST_PLAN_ID = "admin_test";
export const ADMIN_TEST_PLAN: PlanGrant = { amount: 10, days: 1, billingCycle: "monthly" };

// Returns null for any amount that is not a Pro plan price.
export function planForAmount(amount: number): PlanGrant | null {
  return Object.values(PAID_PLANS).find((plan) => plan.amount.toFixed(2) === amount.toFixed(2)) ?? null;
}

// Calls Instamojo's API (version 1.1, which uses the API Key and Auth Token).
// deno-lint-ignore no-explicit-any
export async function instamojoApi(path: string, form?: Record<string, string>): Promise<any> {
  const apiKey = Deno.env.get("INSTAMOJO_API_KEY");
  const authToken = Deno.env.get("INSTAMOJO_AUTH_TOKEN");
  if (!apiKey || !authToken) throw new Error("INSTAMOJO_API_KEY or INSTAMOJO_AUTH_TOKEN is not set");

  const response = await fetch(`https://www.instamojo.com/api/1.1/${path}`, {
    method: form ? "POST" : "GET",
    headers: { "X-Api-Key": apiKey, "X-Auth-Token": authToken },
    body: form ? new URLSearchParams(form) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.success !== true) {
    throw new Error(`Instamojo API ${path} failed (${response.status}): ${JSON.stringify(body?.message ?? null)}`);
  }
  return body;
}

// Instamojo signs every webhook: HMAC-SHA1, keyed with the account's private salt,
// over all values except `mac`, ordered by field name ignoring case, joined with "|".
export async function isValidInstamojoMac(
  fields: Record<string, string>,
  salt: string
): Promise<boolean> {
  const mac = fields.mac?.toLowerCase() ?? "";
  if (!salt || !/^[0-9a-f]{40}$/.test(mac)) return false;

  const message = Object.keys(fields)
    .filter((name) => name !== "mac")
    .sort((a, b) => {
      const [x, y] = [a.toLowerCase(), b.toLowerCase()];
      return x < y ? -1 : x > y ? 1 : 0;
    })
    .map((name) => fields[name])
    .join("|");

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(salt),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["verify"]
  );
  const signature = new Uint8Array(mac.match(/../g)!.map((byte) => parseInt(byte, 16)));
  return crypto.subtle.verify("HMAC", key, signature, encoder.encode(message));
}
