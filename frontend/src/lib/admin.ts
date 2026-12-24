import { supabase } from "@/integrations/supabase/client";

/** Ask the database whether the signed-in user is an admin. The database also enforces it. */
export async function checkIsAdmin(): Promise<boolean> {
  const { data, error } = await supabase.rpc("is_admin");
  if (error) console.error("Admin check failed:", error.message);
  return !error && data === true;
}
