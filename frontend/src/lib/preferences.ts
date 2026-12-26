import { supabase } from "@/integrations/supabase/client";

/** Saves only the given settings and keeps every other one. Throws if it was not saved. */
export async function savePreferences(changes: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.rpc("merge_preferences", { p_changes: changes });
  if (error) throw error;
}
