// Pure helpers for the Instamojo webhook.

export interface PlanGrant {
  days: number;
  billingCycle: "monthly" | "quarterly";
}

// Keep in step with PRO_PLANS in frontend/src/config/payments.ts.
const PLAN_BY_AMOUNT: Record<string, PlanGrant> = {
  "699.00": { days: 31, billingCycle: "monthly" },
  "1279.00": { days: 90, billingCycle: "quarterly" },
};

// Returns null for any amount that is not a Pro plan price.
export function planForAmount(amount: number): PlanGrant | null {
  return PLAN_BY_AMOUNT[amount.toFixed(2)] ?? null;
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
