import fs from "fs/promises";
import path from "path";
import { createSeedDatabase } from "@/data/seedDatabase";
import { PhoenixDatabase } from "@/types/phoenix";
import { getSupabaseAdminClient, isSupabaseConfigured } from "./supabaseAdmin";

const DATA_DIR = path.join(process.env.VERCEL ? "/tmp" : process.cwd(), ".phoenix-data");
const DB_FILE = path.join(DATA_DIR, "db.json");

type UpdateListener = (info: { revision: number; updatedAt: string }) => void;

const globalStore = globalThis as unknown as {
  __phoenixDbCache?: PhoenixDatabase;
  __phoenixListeners?: Set<UpdateListener>;
};

export function getPersistenceMode():
  | "supabase-postgres"
  | "development-local"
  | "ephemeral-demo"
  | "unconfigured" {
  if (isSupabaseConfigured()) return "supabase-postgres";
  if (process.env.NODE_ENV !== "production") return "development-local";
  if (process.env.PHOENIX_ALLOW_EPHEMERAL_STORAGE === "true") return "ephemeral-demo";
  return "unconfigured";
}

function getListeners(): Set<UpdateListener> {
  if (!globalStore.__phoenixListeners) {
    globalStore.__phoenixListeners = new Set();
  }
  return globalStore.__phoenixListeners;
}

export function subscribeToDbUpdates(listener: UpdateListener): () => void {
  const listeners = getListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function broadcastUpdate(db: PhoenixDatabase): void {
  const payload = {
    revision: db.revision ?? 1,
    updatedAt: db.updatedAt ?? new Date().toISOString(),
  };
  for (const listener of getListeners()) {
    try {
      listener(payload);
    } catch {
      // Ignore closed stream listeners
    }
  }
}

export class DatabaseConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatabaseConfigurationError";
  }
}

export class DatabasePersistenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatabasePersistenceError";
  }
}

export function clearServerDbCacheForTests(): void {
  delete globalStore.__phoenixDbCache;
}

function buildSeededDatabase(): PhoenixDatabase {
  const seeded = createSeedDatabase();
  seeded.revision = 1;
  seeded.updatedAt = new Date().toISOString();
  seeded.accounts = seeded.accounts.map((a) => ({ ...a, isDemo: true, isActive: true }));
  seeded.revokedSessions = [];
  seeded.consentRecords = [];
  seeded.auditLogs = [];
  return seeded;
}

export async function readServerDb(): Promise<PhoenixDatabase> {
  const mode = getPersistenceMode();

  if (mode === "unconfigured") {
    throw new DatabaseConfigurationError(
      "Database persistence is not configured. Set SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY in your server environment."
    );
  }

  if (mode === "supabase-postgres") {
    const supabase = getSupabaseAdminClient();
    if (!supabase) {
      throw new DatabaseConfigurationError("Supabase admin client could not be initialized.");
    }

    let data: { payload?: unknown; revision?: number } | null = null;
    let queryError: { message: string } | null = null;

    try {
      const res = await supabase
        .from("phoenix_state")
        .select("payload, revision")
        .eq("id", "main")
        .maybeSingle();
      data = res.data;
      queryError = res.error;
    } catch (err) {
      throw new DatabasePersistenceError(
        `Supabase read failed: ${err instanceof Error ? err.message : "Network or client error"}`
      );
    }

    if (queryError) {
      throw new DatabasePersistenceError(`Supabase read error: ${queryError.message}`);
    }

    if (data?.payload) {
      const parsed = data.payload as Partial<PhoenixDatabase>;
      if (
        typeof parsed.version === "number" &&
        Array.isArray(parsed.students) &&
        Array.isArray(parsed.projects)
      ) {
        const normalized: PhoenixDatabase = {
          ...(parsed as PhoenixDatabase),
          revision: Number(data.revision ?? parsed.revision ?? 1),
          updatedAt: parsed.updatedAt ?? parsed.seededAt ?? new Date().toISOString(),
        };
        globalStore.__phoenixDbCache = normalized;
        return normalized;
      }
      throw new DatabasePersistenceError("Supabase phoenix_state payload failed schema validation.");
    }

    // Empty Supabase table on first boot: seed initial ecosystem row persistently
    const seeded = buildSeededDatabase();
    return writeServerDb(seeded);
  }

  if (globalStore.__phoenixDbCache) {
    return globalStore.__phoenixDbCache;
  }

  try {
    const raw = await fs.readFile(DB_FILE, "utf-8");
    const parsed = JSON.parse(raw) as Partial<PhoenixDatabase>;
    if (
      typeof parsed.version === "number" &&
      Array.isArray(parsed.students) &&
      Array.isArray(parsed.projects)
    ) {
      const normalized: PhoenixDatabase = {
        ...(parsed as PhoenixDatabase),
        revision: parsed.revision ?? 1,
        updatedAt: parsed.updatedAt ?? parsed.seededAt ?? new Date().toISOString(),
      };
      globalStore.__phoenixDbCache = normalized;
      return normalized;
    }
  } catch {
    // Seed fresh local development database on first boot
  }

  const seeded = buildSeededDatabase();
  return writeServerDb(seeded);
}

export async function writeServerDb(db: PhoenixDatabase): Promise<PhoenixDatabase> {
  const mode = getPersistenceMode();

  if (mode === "unconfigured") {
    throw new DatabaseConfigurationError(
      "Database persistence is not configured. Refusing silent in-memory fallback in production."
    );
  }

  const baseRevision =
    mode === "supabase-postgres"
      ? (db.revision ?? 0)
      : (globalStore.__phoenixDbCache?.revision ?? db.revision ?? 0);

  const nextDb: PhoenixDatabase = {
    ...db,
    revision: baseRevision + 1,
    updatedAt: new Date().toISOString(),
  };

  if (mode === "supabase-postgres") {
    const supabase = getSupabaseAdminClient();
    if (!supabase) {
      throw new DatabaseConfigurationError("Supabase admin client could not be initialized.");
    }

    let upsertError: { message: string } | null = null;
    try {
      const res = await supabase.from("phoenix_state").upsert({
        id: "main",
        revision: nextDb.revision,
        payload: nextDb,
        updated_at: nextDb.updatedAt,
      });
      upsertError = res.error;
    } catch (err) {
      throw new DatabasePersistenceError(
        `Supabase write failed: ${err instanceof Error ? err.message : "Network or client error"}`
      );
    }

    if (upsertError) {
      throw new DatabasePersistenceError(`Supabase persistence error: ${upsertError.message}`);
    }

    // Mirror latest audit log safely (audit_logs has no FK blocker)
    if (nextDb.auditLogs && nextDb.auditLogs.length > 0) {
      const latestAudit = nextDb.auditLogs[0];
      try {
        await supabase.from("audit_logs").upsert({
          id: latestAudit.id,
          actor_user_id: latestAudit.actorUserId,
          actor_role: latestAudit.actorRole,
          action: latestAudit.action,
          target_type: latestAudit.targetType,
          target_id: latestAudit.targetId ?? null,
          metadata: latestAudit.metadata ?? {},
          created_at: latestAudit.createdAt,
        });
      } catch {
        // Non-fatal auxiliary mirror failure
      }
    }

    // Mirror latest consent record only when corresponding normalized student row exists
    if (nextDb.consentRecords && nextDb.consentRecords.length > 0) {
      const latestConsent = nextDb.consentRecords[0];
      try {
        const { data: studentExists } = await supabase
          .from("student_profiles")
          .select("id")
          .eq("id", latestConsent.studentId)
          .maybeSingle();

        if (studentExists) {
          await supabase.from("consent_records").upsert({
            id: latestConsent.id,
            student_id: latestConsent.studentId,
            consent_type: latestConsent.consentType,
            granted: latestConsent.granted,
            actor_user_id: latestConsent.actorUserId,
            recorded_at: latestConsent.recordedAt,
          });
        }
      } catch {
        // Non-fatal auxiliary mirror failure
      }
    }
  } else {
    try {
      await fs.mkdir(DATA_DIR, { recursive: true });
      await fs.writeFile(DB_FILE, JSON.stringify(nextDb, null, 2), "utf-8");
    } catch (err) {
      if (mode !== "ephemeral-demo") {
        throw new DatabasePersistenceError(
          `Local development storage write failed: ${err instanceof Error ? err.message : "Unknown error"}`
        );
      }
    }
  }

  globalStore.__phoenixDbCache = nextDb;
  broadcastUpdate(nextDb);
  return nextDb;
}

export async function resetServerDb(): Promise<PhoenixDatabase> {
  const fresh = buildSeededDatabase();
  return writeServerDb(fresh);
}

/**
 * Strips sensitive password fields before returning database JSON to browser clients.
 */
export function sanitizeDatabaseForClient(db: PhoenixDatabase): PhoenixDatabase {
  return {
    ...db,
    accounts: db.accounts.map(({ passwordHash: _h, password: _p, ...safe }) => {
      void _h;
      void _p;
      return safe;
    }),
  };
}
