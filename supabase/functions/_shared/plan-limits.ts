import { DAY, withinLimit } from "./rate-limit.ts";

interface FreeLimit {
  max: number;
  windowSeconds: number;
  message: string;
}

// What the free plan includes. Keep in step with frontend/src/config/planFeatures.ts.
const FREE_LIMITS = {
  mealScan: {
    max: 3,
    windowSeconds: DAY,
    message: "You have used today's 3 free meal scans. Pro includes up to 50 a day.",
  },
  mealItem: {
    max: 10,
    windowSeconds: DAY,
    message: "You have used today's 10 free food re-checks. Pro includes up to 50 a day.",
  },
  workoutPlan: {
    max: 1,
    windowSeconds: 7 * DAY,
    message: "You have used this week's free AI workout plan. Pro includes up to 30 a day.",
  },
  chat: {
    max: 20,
    windowSeconds: DAY,
    message: "You have used today's 20 free coach messages. Pro includes up to 200 a day.",
  },
} satisfies Record<string, FreeLimit>;

export const UPGRADE_REQUIRED = "upgrade_required";

export type FreeUse =
  | { allowed: true; refund: () => Promise<void> }
  | { allowed: false; message: string };

// Counts one use against the free plan. Pro users, and everyone while the paywall
// switch is off, are not counted. Call refund() when the user got nothing for it.
// deno-lint-ignore no-explicit-any
export async function useFreeAllowance(client: any, feature: keyof typeof FREE_LIMITS, userId: string): Promise<FreeUse> {
  const { data: pro, error } = await client.rpc("has_pro_features", { p_user_id: userId });
  if (error) throw new Error("Your plan could not be checked. Please try again.");
  if (pro === true) return { allowed: true, refund: async () => {} };

  const limit = FREE_LIMITS[feature];
  const key = `free:${feature}:${userId}`;
  if (!(await withinLimit(client, key, limit.max, limit.windowSeconds))) {
    return { allowed: false, message: limit.message };
  }
  return {
    allowed: true,
    refund: async () => {
      const { error: refundError } = await client.rpc("refund_rate_limit", { p_key: key });
      if (refundError) console.error("[plan-limits] Refund failed:", refundError);
    },
  };
}
