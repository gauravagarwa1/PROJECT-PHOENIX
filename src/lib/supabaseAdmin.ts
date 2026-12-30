import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { validateStagingSupabaseRuntime } from "./emailSafety";

/**
 * Server-only Supabase Admin client using official `@supabase/supabase-js` SDK.
 * Never import this module in Client Components or expose secret keys via `NEXT_PUBLIC_*`.
 */
export function getSupabaseUrl(): string | null {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  return url?.trim() || null;
}

export function getSupabaseServiceKey(): string | null {
  const secretKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  return secretKey?.trim() || null;
}

export function isSupabaseConfigured(): boolean {
  if (!validateStagingSupabaseRuntime().valid) {
    return false;
  }
  return Boolean(getSupabaseUrl() && getSupabaseServiceKey());
}

export function getSupabaseAdminClient(): SupabaseClient | null {
  if (!validateStagingSupabaseRuntime().valid) {
    return null;
  }
  const url = getSupabaseUrl();
  const secretKey = getSupabaseServiceKey();

  if (!url || !secretKey) {
    return null;
  }

  return createClient(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export async function checkSupabaseConnection(): Promise<{
  configured: boolean;
  connected: boolean;
  error?: string;
}> {
  const isoCheck = validateStagingSupabaseRuntime();
  if (!isoCheck.valid) {
    return {
      configured: true,
      connected: false,
      error: isoCheck.error,
    };
  }
  if (!isSupabaseConfigured()) {
    return { configured: false, connected: false };
  }

  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return { configured: false, connected: false };
  }

  try {
    const { error } = await supabase
      .from("phoenix_state")
      .select("id")
      .limit(1);

    if (error) {
      return {
        configured: true,
        connected: false,
        error: error.message,
      };
    }

    return { configured: true, connected: true };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      error: err instanceof Error ? err.message : "Unknown connection failure",
    };
  }
}
