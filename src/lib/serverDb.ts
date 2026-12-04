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

export async function readServerDb(): Promise<PhoenixDatabase> {
  if (globalStore.__phoenixDbCache) {
    return globalStore.__phoenixDbCache;
  }

  const supabase = getSupabaseAdminClient();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("phoenix_state")
        .select("payload")
        .eq("id", "main")
        .maybeSingle();

      if (!error && data?.payload && Array.isArray((data.payload as PhoenixDatabase).students)) {
        const dbPayload = data.payload as PhoenixDatabase;
        globalStore.__phoenixDbCache = dbPayload;
        return dbPayload;
      }
    } catch {
      // Fall back cleanly if table not yet seeded
    }
  }

  if (getPersistenceMode() !== "unconfigured") {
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
      // Seed fresh database on first boot
    }
  }

  const seeded = createSeedDatabase();
  seeded.revision = 1;
  seeded.updatedAt = new Date().toISOString();
  seeded.accounts = seeded.accounts.map((a) => ({ ...a, isDemo: true }));
  seeded.revokedSessions = [];
  seeded.consentRecords = [];
  seeded.auditLogs = [];
  await writeServerDb(seeded);
  return seeded;
}

export async function writeServerDb(db: PhoenixDatabase): Promise<PhoenixDatabase> {
  const nextDb: PhoenixDatabase = {
    ...db,
    revision: (globalStore.__phoenixDbCache?.revision ?? db.revision ?? 0) + 1,
    updatedAt: new Date().toISOString(),
  };
  globalStore.__phoenixDbCache = nextDb;

  const mode = getPersistenceMode();
  if (mode === "development-local" || mode === "ephemeral-demo") {
    try {
      await fs.mkdir(DATA_DIR, { recursive: true });
      await fs.writeFile(DB_FILE, JSON.stringify(nextDb, null, 2), "utf-8");
    } catch {
      // Graceful no-op if read-only
    }
  }

  const supabase = getSupabaseAdminClient();
  if (supabase) {
    const { error } = await supabase.from("phoenix_state").upsert({
      id: "main",
      revision: nextDb.revision,
      payload: nextDb,
      updated_at: nextDb.updatedAt,
    });
    if (error) {
      throw new Error(`Supabase persistence error: ${error.message}`);
    }

    // Mirror latest audit logs & consent records into normalized tables when present
    if (nextDb.auditLogs && nextDb.auditLogs.length > 0) {
      const latestAudit = nextDb.auditLogs[0];
      void supabase.from("audit_logs").upsert({
        id: latestAudit.id,
        actor_user_id: latestAudit.actorUserId,
        actor_role: latestAudit.actorRole,
        action: latestAudit.action,
        target_type: latestAudit.targetType,
        target_id: latestAudit.targetId ?? null,
        metadata: latestAudit.metadata ?? {},
        created_at: latestAudit.createdAt,
      });
    }
    if (nextDb.consentRecords && nextDb.consentRecords.length > 0) {
      const latestConsent = nextDb.consentRecords[0];
      void supabase.from("consent_records").upsert({
        id: latestConsent.id,
        student_id: latestConsent.studentId,
        consent_type: latestConsent.consentType,
        granted: latestConsent.granted,
        actor_user_id: latestConsent.actorUserId,
        recorded_at: latestConsent.recordedAt,
      });
    }
  }

  broadcastUpdate(nextDb);
  return nextDb;
}

export async function resetServerDb(): Promise<PhoenixDatabase> {
  const fresh = createSeedDatabase();
  fresh.accounts = fresh.accounts.map((a) => ({ ...a, isDemo: true }));
  fresh.revokedSessions = [];
  fresh.consentRecords = [];
  fresh.auditLogs = [];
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
