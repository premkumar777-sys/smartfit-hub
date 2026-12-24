interface RpcClient {
  // deno-lint-ignore no-explicit-any
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: any; error: any }>;
}

export const HOUR = 3600;
export const DAY = 86400;

// cf-connecting-ip is set by Supabase's network edge and cannot be forged by the caller.
export function clientIp(req: Request): string {
  return (
    req.headers.get("cf-connecting-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    "unknown"
  );
}

// Counts one use of `key`. If the counter is unavailable, refuse: these limits protect
// accounts and paid services.
export async function withinLimit(
  client: RpcClient,
  key: string,
  max: number,
  windowSeconds: number
): Promise<boolean> {
  const { data, error } = await client.rpc("take_rate_limit", {
    p_key: key,
    p_max: max,
    p_window_seconds: windowSeconds,
  });
  if (error) console.error("[rate-limit] Counter unavailable:", error);
  return !error && data === true;
}

// Hourly and daily limits for one signed-in user of a paid AI feature.
export async function withinUserLimits(
  client: RpcClient,
  feature: string,
  userId: string,
  perHour: number,
  perDay: number
): Promise<boolean> {
  return (
    (await withinLimit(client, `${feature}:hour:${userId}`, perHour, HOUR)) &&
    (await withinLimit(client, `${feature}:day:${userId}`, perDay, DAY))
  );
}
