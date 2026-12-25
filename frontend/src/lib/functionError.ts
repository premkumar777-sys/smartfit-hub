import type { NavigateFunction } from "react-router-dom";
import { toast } from "sonner";

/** The free plan's allowance is used up, so the way forward is an upgrade. */
export class UpgradeRequiredError extends Error {}

/** Turn a failed Edge Function call into an Error carrying the server's own message. */
export async function toFunctionError(error: any, fallback: string): Promise<Error> {
  let body: any = null;
  try {
    body = await error?.context?.json?.();
  } catch {
    // The response was not JSON.
  }
  const message = body?.error || fallback;
  return body?.code === "upgrade_required" ? new UpgradeRequiredError(message) : new Error(message);
}

/** The message an Edge Function returned, instead of the generic "non-2xx status code". */
export async function getFunctionErrorMessage(error: any, fallback: string): Promise<string> {
  return (await toFunctionError(error, fallback)).message;
}

export function showUpgradePrompt(message: string, navigate: NavigateFunction) {
  toast.info(message, {
    duration: 8000,
    action: { label: "See Pro", onClick: () => navigate("/upgrade") },
  });
}
