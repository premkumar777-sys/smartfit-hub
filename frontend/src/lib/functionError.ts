/** The message an Edge Function returned, instead of the generic "non-2xx status code". */
export async function getFunctionErrorMessage(error: any, fallback: string): Promise<string> {
  try {
    const body = await error?.context?.json?.();
    if (body?.error) return body.error;
  } catch {
    // The response was not JSON.
  }
  return fallback;
}
