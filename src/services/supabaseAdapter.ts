import { PhoenixDatabase } from "@/types/phoenix";

export interface PersistenceAdapter {
  readonly mode: "localStorage" | "supabase";
  load(): Promise<PhoenixDatabase | null>;
  save(db: PhoenixDatabase): Promise<void>;
  clear(): Promise<void>;
}

/**
 * Optional Supabase / PostgreSQL adapter scaffold.
 * Not required for the competition demonstration; the app defaults to LocalStorageAdapter
 * when NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY are absent.
 */
export class SupabasePersistenceAdapter implements PersistenceAdapter {
  readonly mode = "supabase" as const;

  static isConfigured(): boolean {
    return Boolean(
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    );
  }

  async load(): Promise<PhoenixDatabase | null> {
    // Future integration point: fetch serialized workspace snapshot or normalized tables via Supabase client.
    return null;
  }

  async save(db: PhoenixDatabase): Promise<void> {
    // Future integration point: upsert tables (`students`, `projects`, `student_projects`, etc.).
    void db;
  }

  async clear(): Promise<void> {
    // Future integration point.
  }
}
