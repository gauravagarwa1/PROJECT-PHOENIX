import fs from "fs/promises";
import path from "path";
import { createSeedDatabase } from "@/data/seedDatabase";
import { PhoenixDatabase } from "@/types/phoenix";
import {
  isRestrictedEmailEnvironment,
  validateStagingSupabaseRuntime,
} from "./emailSafety";
import { getSupabaseAdminClient, isSupabaseConfigured } from "./supabaseAdmin";

const DATA_DIR =
  process.env.PHOENIX_DATA_DIR?.trim() ||
  path.join(process.env.VERCEL ? "/tmp" : process.cwd(), ".phoenix-data");
const WORKER_SUFFIX = process.env.VITEST_WORKER_ID ? `-w${process.env.VITEST_WORKER_ID}` : "";
const DB_FILE = path.join(DATA_DIR, `db${WORKER_SUFFIX}.json`);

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
  if (!validateStagingSupabaseRuntime().valid) return "unconfigured";
  if (isSupabaseConfigured()) return "supabase-postgres";
  if (process.env.NODE_ENV !== "production") return "development-local";
  if (isRestrictedEmailEnvironment()) return "unconfigured";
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

export class RevisionConflictError extends Error {
  readonly expectedRevision: number;
  readonly actualRevision: number | null;

  constructor(expectedRevision: number, actualRevision: number | null) {
    super(
      `Concurrent write conflict: expected revision ${expectedRevision}, actual revision is ${actualRevision ?? "unknown"}.`
    );
    this.name = "RevisionConflictError";
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
  }
}

export interface WriteServerDbOptions {
  expectedRevision?: number;
  /**
   * Default true: fail closed if mirroring the audit log to Supabase fails.
   * Pass false only during non-security initial bootstrap or forced test resets.
   */
  strictAudit?: boolean;
  /** Intentionally overwrite without checking revision (e.g., resetServerDb). */
  forceOverwrite?: boolean;
}

export function clearServerDbCacheForTests(): void {
  delete globalStore.__phoenixDbCache;
}

export interface DirectDbWriteResult {
  ok: boolean;
  error?: string;
}

export async function recordAuditLogDirect(entry: {
  id: string;
  actorUserId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId?: string;
  metadata?: Record<string, string | number | boolean>;
  createdAt: string;
}): Promise<DirectDbWriteResult> {
  if (getPersistenceMode() !== "supabase-postgres") return { ok: true };
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return { ok: false, error: "Supabase admin client could not be initialized." };
  }
  try {
    const { error } = await supabase.from("audit_logs").upsert({
      id: entry.id,
      actor_user_id: entry.actorUserId,
      actor_role: entry.actorRole,
      action: entry.action,
      target_type: entry.targetType,
      target_id: entry.targetId ?? null,
      metadata: entry.metadata ?? {},
      created_at: entry.createdAt,
    });
    if (error) {
      return { ok: false, error: `Audit log persistence error: ${error.message}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: `Audit log write failed: ${err instanceof Error ? err.message : "Unknown error"}`,
    };
  }
}

export async function mirrorRevokedSessionDirect(record: {
  jti: string;
  userId: string;
  expiresAt: string;
  revokedAt: string;
}): Promise<DirectDbWriteResult> {
  if (getPersistenceMode() !== "supabase-postgres") return { ok: true };
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return { ok: false, error: "Supabase admin client could not be initialized." };
  }
  try {
    const { error } = await supabase.from("revoked_sessions").upsert({
      jti: record.jti,
      user_id: record.userId,
      expires_at: record.expiresAt,
      revoked_at: record.revokedAt,
    });
    if (error) {
      return { ok: false, error: `Revoked session persistence error: ${error.message}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: `Revoked session write failed: ${err instanceof Error ? err.message : "Unknown error"}`,
    };
  }
}

export async function isSessionRevokedInDb(jti: string): Promise<boolean> {
  if (getPersistenceMode() !== "supabase-postgres") return false;
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    throw new DatabaseConfigurationError("Supabase admin client could not be initialized.");
  }
  try {
    const { data, error } = await supabase
      .from("revoked_sessions")
      .select("jti")
      .eq("jti", jti)
      .maybeSingle();
    if (error) {
      throw new DatabasePersistenceError(`Session revocation lookup error: ${error.message}`);
    }
    return Boolean(data?.jti);
  } catch (err) {
    if (
      err instanceof DatabaseConfigurationError ||
      err instanceof DatabasePersistenceError
    ) {
      throw err;
    }
    throw new DatabasePersistenceError(
      `Session revocation lookup failed: ${err instanceof Error ? err.message : "Unknown error"}`
    );
  }
}

export function buildSeededDatabase(): PhoenixDatabase {
  const seeded = createSeedDatabase();
  seeded.revision = 1;
  seeded.updatedAt = new Date().toISOString();
  seeded.accounts = seeded.accounts.map((a) => ({
    ...a,
    isDemo: true,
    isActive: true,
    sessionGeneration: 0,
  }));
  seeded.revokedSessions = [];
  seeded.guardianInvites = [];
  seeded.consentRecords = [];
  seeded.auditLogs = [];
  return seeded;
}

/**
 * Resets ONLY seeded `@phoenix.demo` demo showcase records while strictly preserving
 * all registered customer accounts, student/teacher/parent/counsellor profiles,
 * customer submissions, jobs, applications, interviews, messages, invites, and audit logs.
 */
export function resetDemoRecordsPreservingCustomerData(
  current: PhoenixDatabase
): PhoenixDatabase {
  const freshDemo = buildSeededDatabase();
  const demoAccountIds = new Set(freshDemo.accounts.map((a) => a.id));
  const demoStudentIds = new Set(freshDemo.students.map((s) => s.id));
  const demoTeacherIds = new Set(freshDemo.teachers.map((t) => t.id));
  const demoParentIds = new Set(freshDemo.parents.map((p) => p.id));
  const demoCounsellorIds = new Set(freshDemo.counsellors.map((c) => c.id));
  const demoCompanyIds = new Set(freshDemo.companies.map((c) => c.id));
  const demoJobIds = new Set(freshDemo.jobs.map((j) => j.id));
  const demoNotificationIds = new Set(freshDemo.notifications.map((n) => n.id));

  const isDemoAccount = (a: { id: string; isDemo?: boolean; email: string }) =>
    Boolean(a.isDemo || demoAccountIds.has(a.id) || a.email.toLowerCase().endsWith("@phoenix.demo"));

  return {
    ...current,
    accounts: [
      ...freshDemo.accounts,
      ...current.accounts.filter((a) => !isDemoAccount(a)),
    ],
    students: [
      ...freshDemo.students,
      ...current.students.filter((s) => !demoStudentIds.has(s.id)),
    ],
    teachers: [
      ...freshDemo.teachers,
      ...current.teachers.filter((t) => !demoTeacherIds.has(t.id)),
    ],
    parents: [
      ...freshDemo.parents,
      ...current.parents.filter((p) => !demoParentIds.has(p.id)),
    ],
    counsellors: [
      ...freshDemo.counsellors,
      ...current.counsellors.filter((c) => !demoCounsellorIds.has(c.id)),
    ],
    projects: freshDemo.projects,
    studentProjects: [
      ...freshDemo.studentProjects,
      ...current.studentProjects.filter((sp) => !demoStudentIds.has(sp.studentId)),
    ],
    certificates: [
      ...freshDemo.certificates,
      ...current.certificates.filter((c) => !demoStudentIds.has(c.studentId)),
    ],
    companies: [
      ...freshDemo.companies,
      ...current.companies.filter((c) => !demoCompanyIds.has(c.id)),
    ],
    mentorshipRequests: [
      ...freshDemo.mentorshipRequests,
      ...current.mentorshipRequests.filter((m) => !demoStudentIds.has(m.studentId)),
    ],
    jobs: [
      ...freshDemo.jobs,
      ...current.jobs.filter((j) => !demoJobIds.has(j.id)),
    ],
    applications: [
      ...freshDemo.applications,
      ...current.applications.filter(
        (a) => !demoJobIds.has(a.jobId) && !demoStudentIds.has(a.candidateId)
      ),
    ],
    interviews: [
      ...freshDemo.interviews,
      ...current.interviews.filter(
        (i) => !demoJobIds.has(i.jobId) && !demoStudentIds.has(i.candidateId)
      ),
    ],
    guidanceMeetings: [
      ...freshDemo.guidanceMeetings,
      ...current.guidanceMeetings.filter((g) => !demoStudentIds.has(g.studentId)),
    ],
    careerPrep: [
      ...freshDemo.careerPrep,
      ...current.careerPrep.filter((c) => !demoStudentIds.has(c.studentId)),
    ],
    notifications: [
      ...freshDemo.notifications,
      ...current.notifications.filter(
        (n) =>
          !demoNotificationIds.has(n.id) &&
          (!n.recipientProfileId ||
            (!demoStudentIds.has(n.recipientProfileId) &&
              !demoTeacherIds.has(n.recipientProfileId) &&
              !demoParentIds.has(n.recipientProfileId) &&
              !demoCounsellorIds.has(n.recipientProfileId)))
      ),
    ],
    // Preserve customer security/audit/invite/message records intact
    revokedSessions: current.revokedSessions ?? [],
    passwordResets: current.passwordResets ?? [],
    guardianInvites: current.guardianInvites ?? [],
    parentTeacherMessages: current.parentTeacherMessages ?? [],
    consentRecords: current.consentRecords ?? [],
    auditLogs: current.auditLogs ?? [],
  };
}

export async function readServerDb(): Promise<PhoenixDatabase> {
  const isoCheck = validateStagingSupabaseRuntime();
  if (!isoCheck.valid) {
    throw new DatabaseConfigurationError(isoCheck.error);
  }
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
    try {
      return await writeServerDb(seeded, {
        expectedRevision: 0,
        strictAudit: false,
      });
    } catch (err) {
      if (err instanceof RevisionConflictError) {
        const retryRes = await supabase
          .from("phoenix_state")
          .select("payload, revision")
          .eq("id", "main")
          .maybeSingle();
        if (retryRes.data?.payload) {
          const parsed = retryRes.data.payload as PhoenixDatabase;
          const normalized: PhoenixDatabase = {
            ...parsed,
            revision: Number(retryRes.data.revision ?? parsed.revision ?? 1),
            updatedAt: parsed.updatedAt ?? parsed.seededAt ?? new Date().toISOString(),
          };
          globalStore.__phoenixDbCache = normalized;
          return normalized;
        }
      }
      throw err;
    }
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
  return writeServerDb(seeded, { expectedRevision: 0, strictAudit: false });
}

function isRpcMissingError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = (error.code ?? "").toUpperCase();
  const msg = error.message ?? "";
  return (
    code === "PGRST202" ||
    code === "42883" ||
    /could not find the function|does not exist|not found/i.test(msg)
  );
}

async function readLocalStoredRevision(): Promise<number | null> {
  try {
    const raw = await fs.readFile(DB_FILE, "utf-8");
    const parsed = JSON.parse(raw) as { revision?: unknown };
    if (typeof parsed.revision === "number") {
      return parsed.revision;
    }
  } catch {
    // No local file yet
  }
  return typeof globalStore.__phoenixDbCache?.revision === "number"
    ? globalStore.__phoenixDbCache.revision
    : null;
}

export async function writeServerDb(
  db: PhoenixDatabase,
  options?: WriteServerDbOptions
): Promise<PhoenixDatabase> {
  const isoCheck = validateStagingSupabaseRuntime();
  if (!isoCheck.valid) {
    throw new DatabaseConfigurationError(isoCheck.error);
  }
  const mode = getPersistenceMode();

  if (mode === "unconfigured") {
    throw new DatabaseConfigurationError(
      "Database persistence is not configured. Refusing silent in-memory fallback in production."
    );
  }

  const expectedRevision =
    typeof options?.expectedRevision === "number"
      ? options.expectedRevision
      : (db.revision ?? 0);
  const strictAudit = options?.strictAudit !== false;
  const forceOverwrite = options?.forceOverwrite === true;

  let nextRevision = Math.max(1, expectedRevision + 1);
  if (forceOverwrite && mode !== "supabase-postgres") {
    const existingRev = await readLocalStoredRevision();
    nextRevision = Math.max(nextRevision, (existingRev ?? 0) + 1);
  }

  const nextDb: PhoenixDatabase = {
    ...db,
    revision: nextRevision,
    updatedAt: new Date().toISOString(),
  };

  if (mode === "supabase-postgres") {
    const supabase = getSupabaseAdminClient();
    if (!supabase) {
      throw new DatabaseConfigurationError("Supabase admin client could not be initialized.");
    }

    if (forceOverwrite) {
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
    } else {
      let casApplied = false;
      try {
        const rpcRes = await supabase.rpc("write_phoenix_state_if_revision", {
          p_expected_revision: expectedRevision,
          p_next_revision: nextDb.revision,
          p_payload: nextDb,
          p_updated_at: nextDb.updatedAt,
        });

        if (
          !rpcRes.error &&
          Array.isArray(rpcRes.data) &&
          rpcRes.data.length > 0 &&
          typeof (rpcRes.data[0] as { applied?: unknown }).applied === "boolean"
        ) {
          const row = rpcRes.data[0] as {
            applied: boolean;
            current_revision: number | null;
          };
          if (!row.applied) {
            throw new RevisionConflictError(expectedRevision, row.current_revision);
          }
          casApplied = true;
        } else if (rpcRes.error && !isRpcMissingError(rpcRes.error)) {
          throw new DatabasePersistenceError(`Supabase RPC error: ${rpcRes.error.message}`);
        }
      } catch (err) {
        if (err instanceof RevisionConflictError || err instanceof DatabasePersistenceError) {
          throw err;
        }
        throw new DatabasePersistenceError(
          `Supabase RPC write failed: ${err instanceof Error ? err.message : "Network or client error"}`
        );
      }

      if (!casApplied) {
        try {
          if (expectedRevision > 0) {
            const updateRes = await supabase
              .from("phoenix_state")
              .update({
                revision: nextDb.revision,
                payload: nextDb,
                updated_at: nextDb.updatedAt,
              })
              .eq("id", "main")
              .eq("revision", expectedRevision)
              .select("revision");

            if (updateRes.error) {
              throw new DatabasePersistenceError(
                `Supabase persistence error: ${updateRes.error.message}`
              );
            }

            const matchedRows = Array.isArray(updateRes.data) ? updateRes.data : [];
            if (matchedRows.length === 0) {
              const currentRes = await supabase
                .from("phoenix_state")
                .select("revision")
                .eq("id", "main")
                .maybeSingle();

              if (currentRes.error) {
                throw new DatabasePersistenceError(
                  `Supabase revision check failed: ${currentRes.error.message}`
                );
              }
              if (currentRes.data && typeof currentRes.data.revision === "number") {
                throw new RevisionConflictError(expectedRevision, currentRes.data.revision);
              }

              const insertRes = await supabase
                .from("phoenix_state")
                .insert({
                  id: "main",
                  revision: nextDb.revision,
                  payload: nextDb,
                  updated_at: nextDb.updatedAt,
                })
                .select("revision");

              if (insertRes.error) {
                if (insertRes.error.code === "23505") {
                  throw new RevisionConflictError(expectedRevision, null);
                }
                throw new DatabasePersistenceError(
                  `Supabase insert error: ${insertRes.error.message}`
                );
              }
            }
          } else {
            const insertRes = await supabase
              .from("phoenix_state")
              .insert({
                id: "main",
                revision: nextDb.revision,
                payload: nextDb,
                updated_at: nextDb.updatedAt,
              })
              .select("revision");

            if (insertRes.error) {
              if (insertRes.error.code === "23505") {
                throw new RevisionConflictError(expectedRevision, null);
              }
              throw new DatabasePersistenceError(
                `Supabase insert error: ${insertRes.error.message}`
              );
            }
          }
        } catch (err) {
          if (err instanceof RevisionConflictError || err instanceof DatabasePersistenceError) {
            throw err;
          }
          throw new DatabasePersistenceError(
            `Supabase write failed: ${err instanceof Error ? err.message : "Network or client error"}`
          );
        }
      }
    }

    // Mirror latest audit log safely and fail closed if strictAudit is active.
    if (nextDb.auditLogs && nextDb.auditLogs.length > 0) {
      const latestAudit = nextDb.auditLogs[0];
      try {
        const auditRes = await supabase.from("audit_logs").upsert({
          id: latestAudit.id,
          actor_user_id: latestAudit.actorUserId,
          actor_role: latestAudit.actorRole,
          action: latestAudit.action,
          target_type: latestAudit.targetType,
          target_id: latestAudit.targetId ?? null,
          metadata: latestAudit.metadata ?? {},
          created_at: latestAudit.createdAt,
        });
        if (auditRes.error && strictAudit) {
          throw new DatabasePersistenceError(
            `Audit log persistence failed: ${auditRes.error.message}`
          );
        }
      } catch (err) {
        if (strictAudit) {
          if (err instanceof DatabasePersistenceError) throw err;
          throw new DatabasePersistenceError(
            `Audit log write failed: ${err instanceof Error ? err.message : "Network or client error"}`
          );
        }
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
        // Non-fatal auxiliary normalized table mirror
      }
    }
  } else {
    if (!forceOverwrite) {
      const storedRevision = await readLocalStoredRevision();
      if (storedRevision !== null && storedRevision !== expectedRevision) {
        throw new RevisionConflictError(expectedRevision, storedRevision);
      }
    }
    try {
      await fs.mkdir(DATA_DIR, { recursive: true });
      const serialized = JSON.stringify(nextDb, null, 2);
      const tmpFile = `${DB_FILE}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
      try {
        await fs.writeFile(tmpFile, serialized, "utf-8");
        await fs.rename(tmpFile, DB_FILE);
      } catch {
        // Windows / synced directories (e.g., OneDrive) can hold transient locks blocking rename()
        await fs.unlink(tmpFile).catch(() => {});
        await fs.writeFile(DB_FILE, serialized, "utf-8");
      }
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

export async function mutateServerDbWithConcurrency<T>(
  mutator: (
    currentDb: PhoenixDatabase
  ) =>
    | Promise<{ nextDb: PhoenixDatabase; result: T; skipWrite?: boolean }>
    | { nextDb: PhoenixDatabase; result: T; skipWrite?: boolean },
  options?: { maxRetries?: number; strictAudit?: boolean }
): Promise<{ db: PhoenixDatabase; result: T; skipped?: boolean }> {
  const maxRetries = Math.max(0, options?.maxRetries ?? 3);
  let lastExpected = 0;
  let lastActual: number | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const currentDb = await readServerDb();
    lastExpected = currentDb.revision ?? 0;
    const outcome = await mutator(currentDb);
    if (outcome.skipWrite) {
      return { db: currentDb, result: outcome.result, skipped: true };
    }
    try {
      const saved = await writeServerDb(outcome.nextDb, {
        expectedRevision: lastExpected,
        strictAudit: options?.strictAudit ?? true,
      });
      return { db: saved, result: outcome.result };
    } catch (err) {
      if (err instanceof RevisionConflictError) {
        lastActual = err.actualRevision;
        // Refresh in-memory cache so the next readServerDb() re-fetches from backing store
        delete globalStore.__phoenixDbCache;
        if (attempt < maxRetries) {
          continue;
        }
      }
      throw err;
    }
  }

  throw new RevisionConflictError(lastExpected, lastActual);
}

export async function resetServerDb(): Promise<PhoenixDatabase> {
  const fresh = buildSeededDatabase();
  return writeServerDb(fresh, { forceOverwrite: true, strictAudit: false });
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
