import fs from "fs/promises";
import path from "path";
import { createSeedDatabase } from "@/data/seedDatabase";
import { PhoenixDatabase } from "@/types/phoenix";

const DATA_DIR = path.join(process.env.VERCEL ? "/tmp" : process.cwd(), ".phoenix-data");
const DB_FILE = path.join(DATA_DIR, "db.json");

type UpdateListener = (info: { revision: number; updatedAt: string }) => void;

const globalStore = globalThis as unknown as {
  __phoenixDbCache?: PhoenixDatabase;
  __phoenixListeners?: Set<UpdateListener>;
};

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

  // Optional Supabase REST read if configured
  const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supaKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (supaUrl && supaKey) {
    try {
      const res = await fetch(
        `${supaUrl}/rest/v1/phoenix_state?id=eq.main&select=payload`,
        {
          headers: {
            apikey: supaKey,
            Authorization: `Bearer ${supaKey}`,
          },
          cache: "no-store",
        }
      );
      if (res.ok) {
        const rows = (await res.json()) as { payload?: PhoenixDatabase }[];
        if (rows[0]?.payload?.students) {
          globalStore.__phoenixDbCache = rows[0].payload;
          return rows[0].payload;
        }
      }
    } catch {
      // Fall back to local disk store cleanly
    }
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
    // Seed fresh database on first boot
  }

  const seeded = createSeedDatabase();
  seeded.revision = 1;
  seeded.updatedAt = new Date().toISOString();
  seeded.accounts = seeded.accounts.map((a) => ({ ...a, isDemo: true }));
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

  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(DB_FILE, JSON.stringify(nextDb, null, 2), "utf-8");
  } catch {
    // Graceful no-op if read-only
  }

  // Optional Supabase REST sync if configured
  const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supaKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (supaUrl && supaKey) {
    try {
      await fetch(`${supaUrl}/rest/v1/phoenix_state`, {
        method: "POST",
        headers: {
          apikey: supaKey,
          Authorization: `Bearer ${supaKey}`,
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates",
        },
        body: JSON.stringify({ id: "main", payload: nextDb }),
      });
    } catch {
      // Keep local server cache intact
    }
  }

  broadcastUpdate(nextDb);
  return nextDb;
}

export async function resetServerDb(): Promise<PhoenixDatabase> {
  const fresh = createSeedDatabase();
  fresh.accounts = fresh.accounts.map((a) => ({ ...a, isDemo: true }));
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
