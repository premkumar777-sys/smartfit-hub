import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing Authorization header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 1. Verify user identity using user token
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Invalid or expired session. Please sign in again." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { confirmationPhrase, password } = await req.json().catch(() => ({}));

    // If password provided, verify it
    if (password) {
      const { error: pwdError } = await userClient.auth.signInWithPassword({
        email: user.email!,
        password,
      });
      if (pwdError) {
        return new Response(JSON.stringify({ error: "Incorrect password. Account deletion aborted." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    } else if (confirmationPhrase !== "DELETE") {
      return new Response(JSON.stringify({ error: 'Please enter "DELETE" to confirm permanent account removal.' }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 2. Admin client with service_role privileges to purge user data
    const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const userId = user.id;

    console.log(`[AccountDeletion] Initiating full data purge for user ${userId}`);

    // A. Remove every file the user uploaded. The list is limited, so repeat until empty.
    for (let round = 0; ; round++) {
      const { data: files, error: listError } = await adminClient.rpc("list_user_files", { p_user_id: userId });
      if (listError) throw listError;
      if (!files?.length) break;
      if (round >= 20) throw new Error("Some files could not be removed. Please try again.");

      const byBucket = new Map<string, string[]>();
      for (const file of files) {
        byBucket.set(file.bucket_id, [...(byBucket.get(file.bucket_id) || []), file.name]);
      }
      for (const [bucket, names] of byBucket) {
        const { error: removeError } = await adminClient.storage.from(bucket).remove(names);
        if (removeError) throw removeError;
      }
    }

    // B. Remove rows that are not deleted along with the login
    const { error: dataError } = await adminClient.rpc("delete_user_data", { p_user_id: userId });
    if (dataError) throw dataError;

    // C. Permanently delete the login. The profile, workouts, meals and other rows go with it.
    const { error: deleteAuthError } = await adminClient.auth.admin.deleteUser(userId);
    if (deleteAuthError) {
      console.error("[AccountDeletion] Failed to delete auth user:", deleteAuthError);
      throw deleteAuthError;
    }

    console.log(`[AccountDeletion] User ${userId} successfully purged from auth and database.`);

    return new Response(
      JSON.stringify({
        success: true,
        message: "Your SmartFit AI account and all associated data have been permanently deleted.",
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (error: any) {
    console.error("[AccountDeletion] Error processing account deletion:", error);
    return new Response(
      JSON.stringify({ error: error.message || "Failed to process account deletion request." }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
