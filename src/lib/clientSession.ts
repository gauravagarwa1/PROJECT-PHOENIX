import { PhoenixDatabase, UserRole } from "@/types/phoenix";

const DB_STORAGE_KEY = "phoenix_ecosystem_db_v1";
const SESSION_STORAGE_KEY = "phoenix_demo_session_v1";

export interface DemoSession {
  accountId: string;
  role: UserRole;
  email: string;
  name: string;
  linkedProfileId: string;
  isDemo?: boolean;
  loggedInAt: string;
}

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function isValidDatabasePayload(candidate: unknown): candidate is PhoenixDatabase {
  if (!candidate || typeof candidate !== "object") return false;
  const obj = candidate as Partial<PhoenixDatabase>;
  return (
    typeof obj.version === "number" &&
    Array.isArray(obj.accounts) &&
    Array.isArray(obj.students) &&
    Array.isArray(obj.projects) &&
    Array.isArray(obj.studentProjects) &&
    obj.projects.length > 0
  );
}

export function loadClientSession(): DemoSession | null {
  if (!isBrowser()) return null;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DemoSession>;
    if (!parsed.accountId || !parsed.role || !parsed.linkedProfileId) return null;
    return parsed as DemoSession;
  } catch {
    return null;
  }
}

export function saveClientSessionDirect(session: DemoSession): DemoSession {
  if (isBrowser()) {
    try {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }
  return session;
}

export function clearClientSession(): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function saveClientDatabaseCache(db: PhoenixDatabase): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(db));
  } catch {
    // Ignore quota failures gracefully
  }
}

export function exportDatabaseJsonText(db: PhoenixDatabase): string {
  return JSON.stringify(db, null, 2);
}

export function importDatabaseJsonText(
  jsonText: string
): { ok: true; db: PhoenixDatabase } | { ok: false; error: string } {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!isValidDatabasePayload(parsed)) {
      return {
        ok: false,
        error: "Invalid Project Phoenix JSON format: missing required collections.",
      };
    }
    saveClientDatabaseCache(parsed);
    return { ok: true, db: parsed };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to parse JSON.",
    };
  }
}
