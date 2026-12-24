import { clientIp, HOUR, withinLimit } from "./rate-limit.ts";

const MAX_ATTEMPTS = 5;

export const TOO_MANY_CODES = "Too many codes requested. Please try again in an hour.";

export function generateOTP(): string {
  // 32 random bits over 900,000 codes: the bias is negligible.
  return String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
}

// Each new code resets the attempt counter, so limiting codes is what limits guesses.
// deno-lint-ignore no-explicit-any
export async function canSendCode(client: any, req: Request, recipient: string): Promise<boolean> {
  return (
    (await withinLimit(client, `otp:ip:${clientIp(req)}`, 60, HOUR)) &&
    (await withinLimit(client, `otp:to:${recipient.toLowerCase()}`, 5, HOUR))
  );
}

// Checks an emailed code and uses it up. Returns null when correct, else the reason.
// deno-lint-ignore no-explicit-any
export async function checkEmailOtp(client: any, email: string, otp: unknown): Promise<string | null> {
  const address = email.toLowerCase();
  const { data: stored } = await client.from("email_otps").select("*").eq("email", address).maybeSingle();

  if (!stored) return "No code found for this email. Please request a new one.";
  if (new Date(stored.expires_at) < new Date()) return "Code has expired. Please request a new one.";
  if (stored.attempts >= MAX_ATTEMPTS) return "Too many attempts. Please request a new code.";

  // Claim this attempt before comparing. Only one of several parallel guesses can
  // move the counter on from the value just read; the others are turned away.
  const { data: claimed } = await client
    .from("email_otps")
    .update({ attempts: stored.attempts + 1 })
    .eq("email", address)
    .eq("otp", stored.otp)
    .eq("attempts", stored.attempts)
    .select("email");
  if (!claimed?.length) return "Please try again.";

  if (stored.otp !== String(otp)) return "Incorrect code. Please try again.";

  await client.from("email_otps").delete().eq("email", address);
  return null;
}
