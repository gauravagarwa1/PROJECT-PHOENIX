import { PhoenixDatabase } from "@/types/phoenix";

export interface PersistenceAdapter {
  readonly mode: "localStorage" | "supabase";
  load(): Promise<PhoenixDatabase | null>;
  save(db: PhoenixDatabase): Promise<void>;
  clear(): Promise<void>;
}

/**
 * Client-safe wrapper for server-mediated Supabase persistence via `/api/phoenix`.
 * Privileged database credentials remain strictly server-only inside `src/lib/supabaseAdmin.ts`.
 */
export class SupabasePersistenceAdapter implements PersistenceAdapter {
  readonly mode = "supabase" as const;

  static hasPublicEnv(): boolean {
    return Boolean(
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    );
  }

  async load(): Promise<PhoenixDatabase | null> {
    const res = await fetch("/api/phoenix", { cache: "no-store" });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; db?: PhoenixDatabase };
    return data.ok && data.db ? data.db : null;
  }

  async save(_db: PhoenixDatabase): Promise<void> {
    void _db;
    throw new Error(
      "Full database snapshot writes are disabled for security. Use scoped action operations against POST /api/phoenix."
    );
  }

  async clear(): Promise<void> {
    const res = await fetch("/api/phoenix", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reset" }),
    });
    if (!res.ok) {
      throw new Error(`Unable to reset server state (${res.status}).`);
    }
  }
}
