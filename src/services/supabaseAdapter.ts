import { PhoenixDatabase } from "@/types/phoenix";

export interface PersistenceAdapter {
  readonly mode: "localStorage" | "supabase";
  load(): Promise<PhoenixDatabase | null>;
  save(db: PhoenixDatabase): Promise<void>;
  clear(): Promise<void>;
}

/**
 * Server-backed Supabase / PostgreSQL persistence adapter metadata.
 * Server routes automatically switch to `@supabase/supabase-js` in `src/lib/supabaseAdmin.ts`
 * when `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL`) and `SUPABASE_SECRET_KEY`
 * (or `SUPABASE_SERVICE_ROLE_KEY`) are configured.
 */
export class SupabasePersistenceAdapter implements PersistenceAdapter {
  readonly mode = "supabase" as const;

  static isConfigured(): boolean {
    return Boolean(
      (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL) &&
        (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)
    );
  }

  async load(): Promise<PhoenixDatabase | null> {
    const res = await fetch("/api/phoenix", { cache: "no-store" });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; db?: PhoenixDatabase };
    return data.ok && data.db ? data.db : null;
  }

  async save(db: PhoenixDatabase): Promise<void> {
    await fetch("/api/phoenix", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ db }),
    });
  }

  async clear(): Promise<void> {
    await fetch("/api/phoenix", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reset" }),
    });
  }
}
