import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createSeedDatabase } from "@/data/seedDatabase";
import { hashPassword, signSessionToken, verifyPassword } from "@/lib/auth";
import { hashGuardianInviteCode } from "@/lib/guardianInvite";
import { issuePasswordResetForAccount } from "@/lib/passwordReset";
import { PhoenixDatabase } from "@/types/phoenix";
import {
  BackfillStoreAdapter,
  M2_COMPLETE_TABLE_INVENTORY,
  computeAdultEligibilityFromDob,
  deriveAcademicYearRange,
  deriveDeterministicFallbackDob,
  formatCompatibleScryptHash,
  runCompleteBackfill,
  stableHashJson,
} from "../../docs/phase2-review-sql/scripts/backfill-phase2-relational";
import {
  MissingPredecessorOutboxError,
  OutboxEventRecord,
  OutboxWorkerAdapter,
  UnsupportedOutboxOperationError,
  WorkerLeaseLostError,
  createUniqueWorkerId,
  drainOutboxBatch,
  shouldApplyOutboxEvent,
} from "../../docs/phase2-review-sql/scripts/drain-outbox-worker";
import {
  RelationalSnapshotJson,
  ReverseExportAdapter,
  projectSnapshotToPhoenixDatabase,
  runConsistentReverseExportWithAdapter,
} from "../../docs/phase2-review-sql/scripts/export-relational-to-phoenix-state";
import {
  Phase2RpcGatewayBackend,
  RedactedRecruiterApplicationViewRow,
  RedactedRecruiterInterviewViewRow,
  RpcAuthorizationError,
  commitReverseProjectionAuthenticated,
  grantConsentAuthenticated,
  listRecruiterApplicationsApiDto,
  listRecruiterInterviewsApiDto,
  redeemGuardianInviteAuthenticated,
  replayDeadLetterAuthenticated,
  withdrawConsentAuthenticated,
} from "../../docs/phase2-review-sql/scripts/phase2-rpc-gateway";

const SQL_DIR = path.resolve(process.cwd(), "docs/phase2-review-sql/migrations");
const SQL_FILES = [
  "20261226000000_m1_archive_and_preflight.sql",
  "20261226010000_m2_uuid_schema.sql",
  "20261226020000_m3_grants_triggers_indexes_rls.sql",
  "20261226030000_m4_atomic_rpcs_and_outbox.sql",
];

function createInMemoryRelationalStore(initialDb: PhoenixDatabase, initialRevision = 101) {
  let revision = initialRevision;
  let dbPayload: PhoenixDatabase = structuredClone(initialDb);
  const tables = new Map<string, Array<Record<string, unknown>>>();
  const migrationRuns = new Map<string, Record<string, unknown>>();

  const sqlAuditLogs = [
    {
      id: "audit-sql-only-1",
      actor_user_id: "system",
      actor_role: "system",
      action: "SQL_BASELINE_RECORDED",
      target_type: "system",
      target_id: null,
      metadata: { source: "sql" },
      created_at: "2026-12-01T10:00:00.000Z",
    },
  ];

  const keyFor = (row: Record<string, unknown>, onConflict: string): string =>
    onConflict
      .split(",")
      .map((col) => String(row[col.trim()] ?? ""))
      .join("|");

  const adapter: BackfillStoreAdapter = {
    async readSourceState() {
      return {
        revision,
        payload: structuredClone(dbPayload),
        sqlAuditLogs,
      };
    },
    async getMigrationRun(runKey) {
      return (
        (migrationRuns.get(runKey) as {
          run_key: string;
          source_revision: number;
          payload_sha256: string;
          last_completed_step: string;
          status: string;
        }) ?? null
      );
    },
    async saveMigrationRun(run) {
      migrationRuns.set(run.run_key, { ...run });
    },
    async upsertMany(table, rows, onConflict) {
      const existing = tables.get(table) ?? [];
      const indexByKey = new Map<string, number>();
      existing.forEach((r, idx) => indexByKey.set(keyFor(r, onConflict), idx));
      for (const row of rows) {
        const k = keyFor(row, onConflict);
        const idx = indexByKey.get(k);
        if (idx !== undefined) {
          existing[idx] = { ...existing[idx], ...structuredClone(row) };
        } else {
          indexByKey.set(k, existing.length);
          existing.push(structuredClone(row));
        }
      }
      tables.set(table, existing);
      return existing;
    },
    async selectAll(table) {
      return tables.get(table) ?? [];
    },
  };

  return {
    adapter,
    tables,
    migrationRuns,
    bumpRevision(nextRev: number) {
      revision = nextRev;
      dbPayload = { ...dbPayload, revision: nextRev };
    },
    toSnapshot(capturedAt = "2026-12-26T00:00:00.000Z"): RelationalSnapshotJson {
      const get = (t: string) => structuredClone(tables.get(t) ?? []);
      return {
        capturedAt,
        institutions: get("institutions"),
        companies: get("companies"),
        accounts: get("accounts").map((a) => {
          const cred = (tables.get("account_credentials") ?? []).find((c) => c.account_id === a.id);
          return { ...a, ...(cred ?? {}) };
        }),
        students: get("students"),
        teachers: get("teachers"),
        teacher_assignments: get("teacher_assignments"),
        parents: get("parents"),
        guardian_links: get("guardian_links"),
        counsellors: get("counsellors"),
        counsellor_guidance_notes: get("counsellor_guidance_notes"),
        projects: get("projects"),
        project_assignments: get("project_assignments"),
        project_submissions: get("project_submissions"),
        evaluations: get("evaluations"),
        certificates: get("certificates"),
        skills: get("skills"),
        career_assessments: get("career_assessments"),
        career_prep_profiles: get("career_prep_profiles"),
        career_pathways: get("career_pathways"),
        higher_ed_specializations: get("higher_ed_specializations"),
        mentors: get("mentors"),
        mentorship_requests: get("mentorship_requests"),
        student_timeline_events: get("student_timeline_events"),
        jobs: get("jobs"),
        applications: get("applications"),
        interviews: get("interviews"),
        guidance_meetings: get("guidance_meetings"),
        notifications: get("notifications"),
        revoked_sessions: get("revoked_sessions"),
        password_resets: get("password_resets"),
        guardian_invites: get("guardian_invites"),
        parent_teacher_messages: get("parent_teacher_messages"),
        consent_records: get("consent_records"),
        audit_logs: get("audit_logs"),
      };
    },
  };
}

function buildRichTestDatabase(): PhoenixDatabase {
  const db = createSeedDatabase();
  // Add an account without usable legacy credentials (tests requires_password_reset=true recovery)
  db.accounts.push({
    id: "acc-legacy-nocred",
    email: "legacy.nocred@example.org",
    isDemo: false,
    isActive: true,
    role: "counsellor",
    name: "Legacy Counsellor",
    title: "Senior Counsellor",
    avatarInitials: "LC",
    linkedProfileId: db.counsellors[0]?.id ?? "cou-kavita",
    institution: db.counsellors[0]?.institution ?? "Phoenix International School",
    createdAt: "2026-12-01T10:30:00.000Z",
  });
  // Add profile-only parent & counsellor lacking accounts to verify all 4 role entities support account_id=NULL
  db.parents.push({
    id: "par-profile-only",
    name: "Sunita Verma",
    email: "sunita.verma@phoenix.demo",
    relation: "Mother",
    childStudentId: "stu-ananya-6",
  });
  db.counsellors.push({
    id: "cou-profile-only",
    name: "Raghavendra Joshi",
    email: "raghavendra.j@phoenix.demo",
    specialization: "Technical University Counseling",
    institution: "Phoenix Institute of Technology",
  });

  const firstStudent = db.students[0];
  const firstTeacher = db.teachers[0];
  const firstParent = db.parents[0];
  const firstCounsellor = db.counsellors[0];
  if ((db.parentTeacherMessages ?? []).length === 0 && firstStudent && firstTeacher && firstParent) {
    db.parentTeacherMessages = [
      {
        id: "ptm-test-1",
        studentId: firstStudent.id,
        studentName: firstStudent.name,
        parentId: firstParent.id,
        parentName: firstParent.name,
        teacherId: firstTeacher.id,
        teacherName: firstTeacher.name,
        senderRole: "parent",
        subject: "Project Milestone Check-in",
        message: "How is progress looking this week?",
        createdAt: "2026-12-10T10:00:00.000Z",
        readByTeacher: true,
        readByParent: true,
      },
    ];
  }
  if ((db.guardianInvites ?? []).length === 0 && firstStudent) {
    db.guardianInvites = [
      {
        id: "gi-test-1",
        studentId: firstStudent.id,
        studentEmail: firstStudent.email,
        studentName: firstStudent.name,
        institution: firstStudent.institution,
        codeHash: hashGuardianInviteCode("PHX-GDN-AAA111-BBB222"),
        expiresAt: "2026-12-31T00:00:00.000Z",
        createdByUserId: db.accounts[0]?.id ?? "acc-admin",
        createdByRole: "admin",
        createdAt: "2026-12-10T09:00:00.000Z",
      },
    ];
  }
  if (db.guidanceMeetings.length === 0 && firstStudent && firstCounsellor) {
    db.guidanceMeetings.push({
      id: "gm-test-1",
      studentId: firstStudent.id,
      counsellorId: firstCounsellor.id,
      title: "Stream Exploration Check",
      scheduledDate: "2026-12-28T11:00:00.000Z",
      focusArea: "STEM & Research",
      status: "scheduled",
    });
  }
  if (db.mentorshipRequests.length === 0 && firstStudent && db.mentors[0]) {
    db.mentorshipRequests.push({
      id: "mreq-test-1",
      studentId: firstStudent.id,
      mentorId: db.mentors[0].id,
      topic: "Portfolio Review",
      message: "Would love feedback on my IoT project.",
      status: "pending",
      createdAt: "2026-12-12T10:00:00.000Z",
    });
  }
  db.revokedSessions = [
    {
      jti: "revoked-jti-test-1",
      userId: db.accounts[0]?.id ?? "acc-1",
      revokedAt: "2026-12-15T10:00:00.000Z",
      expiresAt: "2026-12-30T10:00:00.000Z",
    },
  ];
  db.passwordResets = [
    {
      id: "pwr-test-1",
      accountId: "acc-legacy-nocred",
      email: "legacy.nocred@example.org",
      tokenHash: hashGuardianInviteCode("RESET-TOKEN-123"),
      expiresAt: "2026-12-27T10:00:00.000Z",
      createdAt: "2026-12-25T10:00:00.000Z",
      deliveryMethod: "email",
    },
  ];
  db.consentRecords = [
    {
      id: "cr-test-1",
      studentId: firstStudent.id,
      consentType: "recruiter_discovery",
      granted: false,
      actorUserId: db.accounts[0]?.id ?? "acc-1",
      recordedAt: "2026-12-14T10:00:00.000Z",
    },
  ];
  return db;
}

describe("[Static SQL Check] Phase 2 Review SQL Structural & Constraint Validation (M1-M4)", () => {
  it("verifies balanced SQL structure, zero DROP TABLE, strictly scoped RLS SECURITY DEFINER helpers, and M2 table reconciliation", () => {
    const createTableNames: string[] = [];

    for (const file of SQL_FILES) {
      const sql = fs.readFileSync(path.join(SQL_DIR, file), "utf-8");
      const strippedComments = sql
        .replace(/--.*$/gm, "")
        .replace(/\/\*[\s\S]*?\*\//g, "");

      expect(strippedComments).not.toMatch(/\bDROP\s+TABLE\b/i);
      if (file !== SQL_FILES[2]) {
        expect(strippedComments).not.toMatch(/\bSECURITY\s+DEFINER\b/i);
      } else {
        // M3 permits SECURITY DEFINER strictly on read-only phoenix_rls_* boolean helpers pinned with safe search_path & row_security=off
        const secDefHeaders = [
          ...strippedComments.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([\s\S]*?)AS\s+\$\$/gi),
        ].filter((m) => /\bSECURITY\s+DEFINER\b/i.test(m[1]));
        expect(secDefHeaders.length).toBeGreaterThanOrEqual(8);
        for (const hdr of secDefHeaders) {
          expect(hdr[1]).toMatch(/^public\.phoenix_rls_[a-z_]+\(/i);
          expect(hdr[1]).toMatch(/RETURNS\s+boolean/i);
          expect(hdr[1]).toMatch(/SET\s+search_path\s*=\s*''/i);
          expect(hdr[1]).toMatch(/SET\s+row_security\s*=\s*off/i);
        }
      }
      expect(strippedComments).toMatch(/\bBEGIN\s*;/);
      expect(strippedComments).toMatch(/\bCOMMIT\s*;/);

      const dollarMatches = strippedComments.match(/\$\$/g) ?? [];
      expect(dollarMatches.length % 2).toBe(0);

      const withoutDollarBlocks = strippedComments.replace(/\$\$[\s\S]*?\$\$/g, "''");
      const withoutSingleQuotes = withoutDollarBlocks.replace(/'(?:''|[^'])*'/g, "''");
      let depth = 0;
      for (const ch of withoutSingleQuotes) {
        if (ch === "(") depth += 1;
        if (ch === ")") depth -= 1;
        expect(depth).toBeGreaterThanOrEqual(0);
      }
      expect(depth).toBe(0);

      const fnDecls = strippedComments.match(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+[\s\S]*?AS\s+\$\$/gi) ?? [];
      for (const decl of fnDecls) {
        expect(decl).toMatch(/SET\s+search_path\s*=\s*''/i);
      }

      if (file === SQL_FILES[1]) {
        const matches = [...strippedComments.matchAll(/CREATE\s+TABLE\s+public\.([a-z_]+)/gi)];
        for (const m of matches) createTableNames.push(m[1]);
      }
    }

    // Reconcile every single one of the 49 M2 tables + 3 evolved v1 tables = 52 entries
    expect(createTableNames).toHaveLength(49);
    for (const tbl of createTableNames) {
      expect(M2_COMPLETE_TABLE_INVENTORY[tbl], `Unclassified M2 table: ${tbl}`).toBeDefined();
    }
    expect(Object.keys(M2_COMPLETE_TABLE_INVENTORY)).toHaveLength(52);
  });

  it("verifies final security & reliability SQL rules: lease_token fencing, real snapshot_sync, strict platform_admins gating & complete Consent Withdrawn redaction", () => {
    const readSqlNormalized = (filename: string) =>
      fs.readFileSync(path.join(SQL_DIR, filename), "utf-8").replace(/\r\n/g, "\n");
    const m2 = readSqlNormalized(SQL_FILES[1]);
    const m3 = readSqlNormalized(SQL_FILES[2]);
    const m4 = readSqlNormalized(SQL_FILES[3]);

    expect(m2).toContain("account_id uuid UNIQUE REFERENCES public.accounts(id)");
    expect(m2).toContain("can_replay_outbox boolean NOT NULL DEFAULT false");
    expect(m2).toContain("can_commit_global_rollback boolean NOT NULL DEFAULT false");
    expect(m2).toContain("lease_token uuid");
    expect(m2).toContain("CREATE TABLE public.phoenix_state_standby");

    expect(m3).toContain("fn_block_recruiter_actions_without_consent");
    expect(m3).toContain("'phoenix_state_standby'");
    expect(m3).toContain("IF public.phoenix_is_normal_client() THEN\n    RETURN false;\n  END IF;");
    expect(m3).toContain("WHERE a.id = v_actor_uuid\n      AND a.is_active = true");

    // Causal outbox + lease_token + real snapshot_sync + strict platform_admins only + privacy + audit-context
    expect(m4).not.toContain("interval '30 seconds'");
    expect(m4).toContain("lease_token = gen_random_uuid()");
    expect(m4).toContain("apply_outbox_event_atomic(\n  p_event_id uuid,\n  p_worker_id text,\n  p_lease_token uuid\n)");
    expect(m4).toContain("INSERT INTO public.phoenix_state_standby");
    expect(m4).toContain("can_replay_outbox = true");
    expect(m4).toContain("can_commit_global_rollback = true");
    expect(m4).toContain("visible_application_id");
    expect(m4).toContain("visible_interview_id");
    expect(m4).toContain("ELSE 'Consent Withdrawn'\n  END AS status");
    // Ensure submitted_month and interview mode are NULL when consent is withdrawn (no unmasked date/metadata leak)
    expect(m4).toContain("THEN date_trunc('month', app.created_at)\n    ELSE NULL\n  END AS submitted_month");
    expect(m4).toContain("THEN iv.mode\n    ELSE NULL\n  END AS mode");
    // Ensure verify_dob NEVER trusts pre-existing GUCs or falls back to aggregate_id (student UUID)
    expect(m4).not.toContain("COALESCE(v_row.payload->>'actor_account_id', v_row.aggregate_id)");
    expect(m4).toContain("'OUTBOX_DOB_VERIFIED'");
    // Views run as view owner, so company isolation must check auth.uid() IS NULL + session role, never raw current_user owner
    expect(m4).toContain("COALESCE(NULLIF(current_setting('role', true), ''), current_user) IN ('postgres', 'supabase_admin', 'service_role')");
  });

  it("handles all 11 Phase 1/Phase 2 table collisions cleanly without IF NOT EXISTS workarounds and aligns login_rate_limits", () => {
    const m1 = fs.readFileSync(path.join(SQL_DIR, SQL_FILES[0]), "utf-8");
    const m2 = fs.readFileSync(path.join(SQL_DIR, SQL_FILES[1]), "utf-8");
    const runtimeSql = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql"),
      "utf-8"
    );

    const elevenCollisions = [
      "institutions",
      "user_roles",
      "projects",
      "project_assignments",
      "project_submissions",
      "certificates",
      "mentorship_requests",
      "student_portfolios",
      "interviews",
      "notifications",
      "login_rate_limits",
    ];

    for (const tbl of elevenCollisions) {
      expect(m1, `M1 missing collision check for ${tbl}`).toContain(`'${tbl}'`);
      expect(m2, `M2 missing archive relocation for ${tbl}`).toContain(`'${tbl}'`);
    }

    // M2 never uses CREATE TABLE IF NOT EXISTS to silently paper over schema incompatibilities
    expect(m2).not.toMatch(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+public\./i);

    // M2 public.login_rate_limits schema must remain aligned with 20261226040000 runtime indexes & RPCs
    expect(m2).toContain("CREATE TABLE public.login_rate_limits");
    expect(m2).toContain("scope text NOT NULL DEFAULT 'login'");
    expect(m2).toContain("attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0)");
    expect(m2).toContain("expires_at timestamptz NOT NULL DEFAULT");
    expect(m2).toContain("DROP CONSTRAINT IF EXISTS consent_records_student_id_fkey");
    expect(runtimeSql).toContain("CREATE INDEX IF NOT EXISTS login_rate_limits_expires_idx");
    expect(runtimeSql).toContain("CREATE INDEX IF NOT EXISTS login_rate_limits_scope_updated_idx");
  });
});

describe("[In-Memory Simulation] Missing Account References, Credential Idempotency & Complete Backfill", () => {
  it("resolves all 9 seed profile-only records without creating bogus accounts or credentials", async () => {
    const db = buildRichTestDatabase();
    const store = createInMemoryRelationalStore(db, 101);

    const dryRun = await runCompleteBackfill(store.adapter, { mode: "dry-run" });
    expect(dryRun.profileOnlyRecordsWithoutAccount.students).toEqual([
      "stu-ananya-6",
      "stu-kabir-8",
      "stu-diya-12",
      "grad-rohan",
      "grad-sneha",
      "grad-arjun-bio",
      "grad-mehak-private",
    ]);
    expect(dryRun.profileOnlyRecordsWithoutAccount.teachers).toEqual(["tea-arjun", "tea-sonia"]);
    expect(dryRun.profileOnlyRecordsWithoutAccount.parents).toEqual(["par-profile-only"]);
    expect(dryRun.profileOnlyRecordsWithoutAccount.counsellors).toEqual(["cou-profile-only"]);

    const res = await runCompleteBackfill(store.adapter, { mode: "apply" });
    expect(res.academicYearUsed).toEqual(deriveAcademicYearRange(db.seededAt, 4));
    expect(res.entityCounts.accounts.destination).toBe(db.accounts.length);
    expect(res.entityCounts.account_credentials.destination).toBe(db.accounts.length);

    const accountIds = new Set((store.tables.get("accounts") ?? []).map((a) => String(a.id)));
    for (const tbl of ["students", "teachers", "parents", "counsellors"]) {
      for (const row of store.tables.get(tbl) ?? []) {
        if (row.account_id !== null) {
          expect(accountIds.has(String(row.account_id)), `Dangling account_id on ${tbl}`).toBe(true);
        }
      }
    }

    // Legacy profile-only students specifically hold account_id === null
    const rohan = (store.tables.get("students") ?? []).find((s) => s.legacy_id === "grad-rohan")!;
    const ananya = (store.tables.get("students") ?? []).find((s) => s.legacy_id === "stu-ananya-6")!;
    const arjunTc = (store.tables.get("teachers") ?? []).find((t) => t.legacy_id === "tea-arjun")!;
    expect(rohan.account_id).toBeNull();
    expect(ananya.account_id).toBeNull();
    expect(arjunTc.account_id).toBeNull();
  });

  it("preserves exact existing valid scrypt credential salts across resumed & duplicate runs", async () => {
    const db = buildRichTestDatabase();
    const store = createInMemoryRelationalStore(db, 101);

    // Partial failure after tenants step does NOT touch accounts; run up through accounts_credentials then fail later
    await expect(
      runCompleteBackfill(store.adapter, {
        mode: "apply",
        runKey: "cred-salt-run",
        failAfterStep: "role_entities_and_links",
      })
    ).rejects.toThrow(/Injected partial failure/);

    const demoAcc = db.accounts.find((a) => Boolean(a.password))!;
    const accRow = (store.tables.get("accounts") ?? []).find((a) => a.legacy_id === demoAcc.id)!;
    const credBefore = (store.tables.get("account_credentials") ?? []).find((c) => c.account_id === accRow.id)!;
    const hashBeforeResume = String(credBefore.password_hash);
    expect(verifyPassword(demoAcc.password!, hashBeforeResume)).toBe(true);

    // Reset checkpoint to re-run step 1 (`accounts_credentials`) intentionally and assert salt is NOT regenerated
    await store.adapter.saveMigrationRun({
      run_key: "cred-salt-run",
      source_revision: 101,
      payload_sha256: stableHashJson(db),
      last_completed_step: "tenants",
      status: "in_progress",
      entity_counts: {},
      anomalies: [],
    });

    await runCompleteBackfill(store.adapter, { mode: "apply", runKey: "cred-salt-run", resume: true });
    const credAfter = (store.tables.get("account_credentials") ?? []).find((c) => c.account_id === accRow.id)!;
    expect(credAfter.password_hash).toBe(hashBeforeResume);
    expect(verifyPassword("CheckPass#1", formatCompatibleScryptHash("CheckPass#1"))).toBe(true);

    // Verify requires_password_reset for account without legacy credentials
    const noCredAcc = (store.tables.get("accounts") ?? []).find((a) => a.legacy_id === "acc-legacy-nocred")!;
    const noCred = (store.tables.get("account_credentials") ?? []).find((c) => c.account_id === noCredAcc.id)!;
    expect(noCred.password_hash).toBeNull();
    expect(noCred.requires_password_reset).toBe(true);

    const { rawToken } = issuePasswordResetForAccount(db, db.accounts.find((a) => a.id === "acc-legacy-nocred")!, "email");
    expect(rawToken.length).toBeGreaterThanOrEqual(32);
    expect(verifyPassword("Recovered#2026", hashPassword("Recovered#2026"))).toBe(true);
  });

  it("aborts immediately on mid-run source mutation AND validates deterministic DOB & custom academic year calculation", async () => {
    const dobA = deriveDeterministicFallbackDob({ age: 16 }, "2026-12-01T10:30:00.000Z");
    const dobB = deriveDeterministicFallbackDob({ age: 16 }, "2026-12-01T10:30:00.000Z");
    expect(dobA).toEqual({ dateOfBirth: "2010-01-01", dobVerified: false });
    expect(dobA).toEqual(dobB);
    const customAy = deriveAcademicYearRange("2026-02-15T00:00:00.000Z", 4);
    expect(customAy).toEqual({ label: "2025-2026", startsOn: "2025-04-01", endsOn: "2026-03-31" });

    const db = buildRichTestDatabase();
    const store = createInMemoryRelationalStore(db, 101);
    const wrapped: BackfillStoreAdapter = {
      ...store.adapter,
      async upsertMany(table, rows, onConflict) {
        const out = await store.adapter.upsertMany(table, rows, onConflict);
        if (table === "jobs") store.bumpRevision(102);
        return out;
      },
    };
    await expect(runCompleteBackfill(wrapped, { mode: "apply", runKey: "mid-rev-race" })).rejects.toThrow(
      /Source revision conflict/
    );
    expect((await store.adapter.getMigrationRun("mid-rev-race"))?.status).toBe("aborted_revision_conflict");
  });

  it("rejects interview, submission/evaluation, and strict cross-institution consistency violations", async () => {
    const dbIv = buildRichTestDatabase();
    dbIv.interviews[0].jobId = "wrong-job";
    await expect(runCompleteBackfill(createInMemoryRelationalStore(dbIv).adapter, { mode: "dry-run" })).rejects.toThrow(
      /inconsistent with application/
    );

    const dbEval = buildRichTestDatabase();
    const sp = dbEval.studentProjects.find((x) => x.submission && x.aiReport)!;
    sp.aiReport!.submissionId = "mismatched-sub";
    await expect(runCompleteBackfill(createInMemoryRelationalStore(dbEval).adapter, { mode: "dry-run" })).rejects.toThrow(
      /submissionId/
    );
  });
});

describe("[In-Memory Simulation] Causal Outbox: Lease Ownership, Missing Predecessor & 0-Row Target Guard", () => {
  function createStrictOutboxHarness() {
    const events: OutboxEventRecord[] = [];
    const checkpoints = new Map<string, number>();
    const targets = new Map<string, { consent: boolean; bio: string; version: number }>();
    const standbyState: { source_version: number; payload_sha256: string; payload: Record<string, unknown> }[] = [];
    let failOnId: string | null = null;
    let failSnapshotExport = false;

    const adapter: OutboxWorkerAdapter = {
      async reclaimStaleLocks(staleAfterMs, expectedLeaseToken) {
        const cutoff = Date.now() - staleAfterMs;
        let n = 0;
        for (const e of events) {
          if (
            e.status === "processing" &&
            e.locked_at &&
            new Date(e.locked_at).getTime() < cutoff &&
            (!expectedLeaseToken || e.lease_token === expectedLeaseToken)
          ) {
            e.status = "retry_scheduled";
            e.locked_at = null;
            e.locked_by = null;
            e.lease_token = null;
            n += 1;
          }
        }
        return n;
      },
      async claimBatch(workerId, limit) {
        const sorted = [...events].sort((a, b) => a.aggregate_version - b.aggregate_version || a.sequence_no - b.sequence_no);
        const claimed: OutboxEventRecord[] = [];
        const picked = new Set<string>();
        for (const e of sorted) {
          if (claimed.length >= limit) break;
          const k = `${e.aggregate_type}:${e.aggregate_id}`;
          if (picked.has(k)) continue;
          const blockedByFlight = events.some(
            (x) =>
              x.aggregate_type === e.aggregate_type &&
              x.aggregate_id === e.aggregate_id &&
              (x.status === "processing" || x.status === "dead_letter") &&
              x.aggregate_version <= e.aggregate_version
          );
          if (blockedByFlight) continue;
          const cp = checkpoints.get(k) ?? 0;
          if ((e.status === "pending" || e.status === "retry_scheduled") && e.aggregate_version === cp + 1) {
            e.status = "processing";
            e.locked_at = new Date().toISOString();
            e.locked_by = workerId;
            e.lease_token = crypto.randomUUID();
            picked.add(k);
            claimed.push({ ...e });
          }
        }
        return claimed;
      },
      async applyEventAtomic(claimedEvent, workerId, leaseToken) {
        const event = events.find((e) => e.id === claimedEvent.id);
        if (
          !event ||
          !leaseToken ||
          event.status !== "processing" ||
          event.locked_by !== workerId ||
          event.lease_token !== leaseToken ||
          !event.locked_at ||
          Date.now() - new Date(event.locked_at).getTime() >= 5 * 60 * 1000
        ) {
          throw new WorkerLeaseLostError(workerId);
        }
        const k = `${event.aggregate_type}:${event.aggregate_id}`;
        const cp = checkpoints.get(k) ?? 0;
        const decision = shouldApplyOutboxEvent(event.aggregate_version, cp);
        if (decision === "skip_stale_or_duplicate") {
          event.status = "processed";
          event.locked_at = null;
          event.locked_by = null;
          event.lease_token = null;
          return "skipped_stale_or_duplicate";
        }
        if (decision === "missing_predecessor") {
          throw new MissingPredecessorOutboxError(k, cp + 1, event.aggregate_version);
        }
        if (failOnId === event.id) {
          throw new Error("Injected target DB write error");
        }

        if (event.operation === "withdraw_consent" || event.operation === "upsert") {
          const existingTarget = targets.get(event.aggregate_id);
          if (!existingTarget) {
            throw new Error(`Outbox target ${k} not found (0 rows affected)`);
          }
          if (event.operation === "withdraw_consent") {
            targets.set(event.aggregate_id, { ...existingTarget, consent: false, version: event.aggregate_version });
          } else {
            targets.set(event.aggregate_id, {
              ...existingTarget,
              bio: String(event.payload.bio ?? existingTarget.bio),
              version: event.aggregate_version,
            });
          }
        } else if (event.operation === "snapshot_sync") {
          if (failSnapshotExport) {
            throw new Error("snapshot_sync failed: relational snapshot returned empty or invalid payload");
          }
          const snapPayload = { capturedAt: new Date().toISOString(), targetsCount: targets.size };
          const curStandby = standbyState[0];
          if (curStandby && curStandby.source_version >= event.aggregate_version) {
            throw new Error(`snapshot_sync standby write affected 0 rows or attempted stale version ${event.aggregate_version}`);
          }
          standbyState[0] = {
            source_version: event.aggregate_version,
            payload_sha256: stableHashJson(snapPayload),
            payload: snapPayload,
          };
        } else if (event.operation === "verify_dob" || event.operation === "delete") {
          // Validated
        } else {
          throw new UnsupportedOutboxOperationError(event.operation);
        }

        checkpoints.set(k, event.aggregate_version);
        event.status = "processed";
        event.locked_at = null;
        event.locked_by = null;
        event.lease_token = null;
        return "processed";
      },
      async markEventFailed(eventId, workerId, leaseToken, errorMessage) {
        const ev = events.find((e) => e.id === eventId)!;
        if (ev.status !== "processing" || ev.locked_by !== workerId || ev.lease_token !== leaseToken) {
          throw new WorkerLeaseLostError(workerId);
        }
        ev.attempt_count += 1;
        ev.locked_at = null;
        ev.locked_by = null;
        ev.lease_token = null;
        ev.last_error = errorMessage;
        ev.status = ev.attempt_count >= 10 ? "dead_letter" : "retry_scheduled";
        return ev.status;
      },
      async replayDeadLetter(eventId) {
        const ev = events.find((e) => e.id === eventId && e.status === "dead_letter")!;
        ev.status = "pending";
        ev.attempt_count = 0;
      },
      async reconcileOutboxState() {
        const minByAgg = new Map<string, number>();
        for (const e of events) {
          if (e.status === "pending" || e.status === "retry_scheduled" || e.status === "processing") {
            const k = `${e.aggregate_type}:${e.aggregate_id}`;
            const cur = minByAgg.get(k);
            if (cur === undefined || e.aggregate_version < cur) minByAgg.set(k, e.aggregate_version);
          }
        }
        let gaps = 0;
        for (const [k, minVer] of minByAgg.entries()) {
          if (minVer > (checkpoints.get(k) ?? 0) + 1) gaps += 1;
        }
        return {
          pendingCount: events.filter((e) => e.status === "pending").length,
          retryScheduledCount: events.filter((e) => e.status === "retry_scheduled").length,
          processingCount: events.filter((e) => e.status === "processing").length,
          staleProcessingCount: 0,
          deadLetterCount: events.filter((e) => e.status === "dead_letter").length,
          causalVersionGapCount: gaps,
        };
      },
    };

    return {
      events,
      checkpoints,
      targets,
      standbyState,
      adapter,
      setFail: (id: string | null) => (failOnId = id),
      setFailSnapshot: (flag: boolean) => (failSnapshotExport = flag),
    };
  }

  it("blocks missing predecessor, fences stale workers sharing identical PID via CSPRNG lease_token, and tests real snapshot_sync success & failure", async () => {
    const h = createStrictOutboxHarness();
    const hoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();

    // Unique worker identity never relies solely on PID
    expect(createUniqueWorkerId(1)).not.toBe(createUniqueWorkerId(1));

    // Missing predecessor v2 when v1 missing -> never bypassed
    h.events.push({
      id: "ev-gap",
      sequence_no: 1,
      idempotency_key: "stu-gap:2",
      aggregate_type: "student",
      aggregate_id: "stu-gap",
      aggregate_version: 2,
      operation: "upsert",
      payload: { bio: "should not apply" },
      status: "pending",
      attempt_count: 0,
      next_attempt_at: hoursAgo,
      created_at: hoursAgo,
    });
    expect(await h.adapter.claimBatch("worker_pid_1", 10)).toEqual([]);

    // Same-PID lease fencing: two containers both identify as `worker_pid_1`; Worker A holds expired tok-1,
    // Worker B reclaims and receives fresh CSPRNG tok-2; Worker A presenting tok-1 MUST fail cleanly
    h.targets.set("stu-live", { consent: true, bio: "orig", version: 0 });
    h.events.push({
      id: "ev-same-pid",
      sequence_no: 2,
      idempotency_key: "stu-live:1",
      aggregate_type: "student",
      aggregate_id: "stu-live",
      aggregate_version: 1,
      operation: "upsert",
      payload: { bio: "worker-b-won" },
      status: "processing",
      attempt_count: 0,
      next_attempt_at: hoursAgo,
      locked_at: hoursAgo,
      locked_by: "worker_pid_1",
      lease_token: "11111111-1111-4111-a111-111111111111",
      created_at: hoursAgo,
    });
    expect(await h.adapter.reclaimStaleLocks(5 * 60 * 1000)).toBe(1);
    const claimedBySamePidB = await h.adapter.claimBatch("worker_pid_1", 10);
    expect(claimedBySamePidB).toHaveLength(1);
    expect(claimedBySamePidB[0].lease_token).not.toBe("11111111-1111-4111-a111-111111111111");

    await expect(
      h.adapter.applyEventAtomic(claimedBySamePidB[0], "worker_pid_1", "11111111-1111-4111-a111-111111111111")
    ).rejects.toThrow(WorkerLeaseLostError);
    await expect(
      h.adapter.applyEventAtomic(claimedBySamePidB[0], "worker_pid_1", claimedBySamePidB[0].lease_token!)
    ).resolves.toBe("processed");
    expect(h.targets.get("stu-live")?.bio).toBe("worker-b-won");

    // snapshot_sync failure does NOT mark processed; retry after healing populates standby payload + SHA-256
    h.events.push({
      id: "ev-snap-1",
      sequence_no: 3,
      idempotency_key: "standby:1",
      aggregate_type: "system_standby",
      aggregate_id: "main",
      aggregate_version: 1,
      operation: "snapshot_sync",
      payload: {},
      status: "pending",
      attempt_count: 0,
      next_attempt_at: hoursAgo,
      created_at: hoursAgo,
    });
    h.setFailSnapshot(true);
    const failMetrics = await drainOutboxBatch(h.adapter, createUniqueWorkerId(1), 10);
    expect(failMetrics.processed).toBe(0);
    expect(failMetrics.retried).toBe(1);
    expect(h.standbyState).toHaveLength(0);
    expect(h.checkpoints.get("system_standby:main")).toBeUndefined();

    h.setFailSnapshot(false);
    const okMetrics = await drainOutboxBatch(h.adapter, createUniqueWorkerId(1), 10);
    expect(okMetrics.processed).toBe(1);
    expect(h.standbyState[0].source_version).toBe(1);
    expect(h.standbyState[0].payload_sha256).toHaveLength(64);
  });
});

describe("[In-Memory Simulation] Recruiter Full Redaction, Action Lockout & Platform-Operator RPC Boundaries", () => {
  it("returns Consent Withdrawn status, nulls correlation IDs/timestamps, and denies ordinary institution admins global ops", async () => {
    const calledOps: string[] = [];
    const sampleApp: RedactedRecruiterApplicationViewRow = {
      visible_application_id: "app-1",
      company_id: "comp-1",
      job_id: "job-1",
      visible_candidate_id: "stu-adult-1",
      status: "shortlisted",
      visible_created_at: "2026-12-20T09:15:30.000Z",
      submitted_month: "2026-12-01T00:00:00.000Z",
      visible_updated_at: "2026-12-20T10:00:00.000Z",
      is_profile_visible: true,
      candidate_display_label: "Rohan Iyer",
      visible_skills: ["TypeScript"],
      visible_portfolio_slug: "rohan-iyer",
      visible_match_score: 92,
      visible_cover_note: "Strong builder.",
    };

    let candidateConsented = true;
    const accounts = new Map([
      ["acc-stu-1", { accountId: "acc-stu-1", role: "student" as const, institutionId: "inst-1", companyId: null, isActive: true, isPlatformAdmin: false, canReplayOutbox: false, canCommitGlobalRollback: false, sessionGeneration: 1 }],
      ["acc-parent-1", { accountId: "acc-parent-1", role: "parent" as const, institutionId: null, companyId: null, isActive: true, isPlatformAdmin: false, canReplayOutbox: false, canCommitGlobalRollback: false, sessionGeneration: 0 }],
      ["acc-inst-admin", { accountId: "acc-inst-admin", role: "admin" as const, institutionId: "inst-1", companyId: null, isActive: true, isPlatformAdmin: false, canReplayOutbox: false, canCommitGlobalRollback: false, sessionGeneration: 0 }],
      ["acc-platform-ops", { accountId: "acc-platform-ops", role: "admin" as const, institutionId: null, companyId: null, isActive: true, isPlatformAdmin: true, canReplayOutbox: true, canCommitGlobalRollback: true, sessionGeneration: 0 }],
      ["acc-rec-1", { accountId: "acc-rec-1", role: "recruiter" as const, institutionId: null, companyId: "comp-1", isActive: true, isPlatformAdmin: false, canReplayOutbox: false, canCommitGlobalRollback: false, sessionGeneration: 0 }],
    ]);

    const backend: Phase2RpcGatewayBackend = {
      async isSessionRevoked() {
        return false;
      },
      async loadActiveAccountById(id) {
        return accounts.get(id) ?? null;
      },
      async loadStudentOwnership() {
        return { studentId: "stu-1", studentAccountId: "acc-stu-1", institutionId: "inst-1" };
      },
      async isActiveVerifiedGuardian(parentAccId, studentId, instId) {
        return parentAccId === "acc-parent-1" && studentId === "stu-1" && instId === "inst-1";
      },
      async callRedeemExistingParentRpc(params) {
        calledOps.push(`redeem:${params.parentAccountId}`);
        return params;
      },
      async callWithdrawConsentRpc(params) {
        candidateConsented = false;
        calledOps.push(`withdraw:${params.verifiedActorAccountId}`);
        return params;
      },
      async callGrantConsentRpc(params) {
        candidateConsented = true;
        calledOps.push(`grant:${params.verifiedActorAccountId}`);
        return params;
      },
      async callReplayDeadLetterRpc(params) {
        calledOps.push(`replay:${params.verifiedOperatorAccountId}`);
        return params;
      },
      async callCommitReverseProjectionRpc(params) {
        calledOps.push(`reverse:${params.verifiedOperatorAccountId}`);
        return params;
      },
      async queryRedactedRecruiterApplications() {
        return candidateConsented
          ? [sampleApp]
          : [
              {
                ...sampleApp,
                visible_application_id: "should-be-masked",
                visible_candidate_id: "should-be-masked",
                status: "shortlisted",
                visible_created_at: "2026-12-10T00:00:00.000Z",
                submitted_month: "2026-12-01T00:00:00.000Z",
                visible_updated_at: "2026-12-10T00:00:00.000Z",
                is_profile_visible: false,
                candidate_display_label: "Real Candidate Name",
                visible_skills: ["SQL"],
                visible_portfolio_slug: "real-slug",
                visible_match_score: 92,
                visible_cover_note: "Should be redacted",
              },
            ];
      },
      async queryRedactedRecruiterInterviews(companyId): Promise<RedactedRecruiterInterviewViewRow[]> {
        return candidateConsented
          ? [
              {
                visible_interview_id: "int-1",
                company_id: companyId,
                visible_application_id: "app-1",
                job_id: "job-1",
                visible_candidate_id: "stu-1",
                visible_scheduled_at: "2026-12-20T10:00:00.000Z",
                mode: "Portfolio Walkthrough",
                visible_interviewer: "Lead",
                status: "scheduled",
                visible_meeting_url: "https://meet.example/1",
                visible_notes: "Prepare rubric",
                is_profile_visible: true,
                candidate_display_label: "Aarav Graduate",
              },
            ]
          : [
              {
                visible_interview_id: "leak-int",
                company_id: companyId,
                visible_application_id: "leak-app",
                job_id: "job-1",
                visible_candidate_id: "leak-stu",
                visible_scheduled_at: "2026-12-20T10:00:00.000Z",
                mode: "Portfolio Walkthrough",
                visible_interviewer: "Lead",
                status: "scheduled",
                visible_meeting_url: "https://meet.example/1",
                visible_notes: "Leaked note",
                is_profile_visible: false,
                candidate_display_label: "Leaked Name",
              },
            ];
      },
    };

    const stuToken = signSessionToken({ accountId: "acc-stu-1", role: "student", email: "s@x", name: "S", linkedProfileId: "stu-1", gen: 1 });
    const instAdminToken = signSessionToken({ accountId: "acc-inst-admin", role: "admin", email: "ia@x", name: "IA", linkedProfileId: "adm-1", gen: 0 });
    const platformOpsToken = signSessionToken({ accountId: "acc-platform-ops", role: "admin", email: "po@x", name: "PO", linkedProfileId: "ops-1", gen: 0 });
    const recToken = signSessionToken({ accountId: "acc-rec-1", role: "recruiter", email: "r@x", name: "R", linkedProfileId: "rec-1", gen: 0 });
    const parentToken = signSessionToken({ accountId: "acc-parent-1", role: "parent", email: "p@x", name: "P", linkedProfileId: "par-1", gen: 0 });

    // Ordinary institution admin MUST be denied BOTH global dead-letter replay AND global reverse projection
    await expect(
      replayDeadLetterAuthenticated(instAdminToken, backend, { eventId: "ev-1", reason: "Trying global replay as school admin" })
    ).rejects.toThrow(RpcAuthorizationError);
    await expect(
      commitReverseProjectionAuthenticated(instAdminToken, backend, {
        expectedRevision: 101,
        targetRevision: 102,
        phoenixPayload: {},
        guardianArchive: [],
        studentArchive: [],
        reason: "Trying global rollback as school admin",
      })
    ).rejects.toThrow(RpcAuthorizationError);

    // Explicit platform_admins operator succeeds
    await replayDeadLetterAuthenticated(platformOpsToken, backend, { eventId: "ev-1", reason: "Authorized platform recovery" });
    await commitReverseProjectionAuthenticated(platformOpsToken, backend, {
      expectedRevision: 101,
      targetRevision: 102,
      phoenixPayload: {},
      guardianArchive: [],
      studentArchive: [],
      reason: "Authorized global staging rollback",
    });

    // Recruiter API DTO before & after consent withdrawal: internal history kept, employer receives redacted status/null IDs/timestamps
    const beforeApps = await listRecruiterApplicationsApiDto(recToken, backend);
    expect(beforeApps[0].status).toBe("shortlisted");
    expect(beforeApps[0].visible_application_id).toBe("app-1");

    await withdrawConsentAuthenticated(stuToken, backend, {
      studentId: "stu-1",
      reason: "Opt out",
      untrustedActorAccountId: "acc-forged-attacker",
    });
    const afterApps = await listRecruiterApplicationsApiDto(recToken, backend);
    expect(afterApps[0]).toEqual({
      visible_application_id: null,
      company_id: "comp-1",
      job_id: "job-1",
      visible_candidate_id: null,
      status: "Consent Withdrawn",
      visible_created_at: null,
      submitted_month: null,
      visible_updated_at: null,
      is_profile_visible: false,
      candidate_display_label: "Consent Withdrawn",
      visible_skills: [],
      visible_portfolio_slug: null,
      visible_match_score: null,
      visible_cover_note: "[Redacted — Consent Withdrawn]",
    });

    const afterInterviews = await listRecruiterInterviewsApiDto(recToken, backend);
    expect(afterInterviews[0]).toEqual({
      visible_interview_id: null,
      company_id: "comp-1",
      visible_application_id: null,
      job_id: "job-1",
      visible_candidate_id: null,
      visible_scheduled_at: null,
      mode: null,
      visible_interviewer: null,
      status: "Consent Withdrawn",
      visible_meeting_url: null,
      visible_notes: "[Redacted — Consent Withdrawn]",
      is_profile_visible: false,
      candidate_display_label: "Consent Withdrawn",
    });

    // Reject forged/spoofed actor audit-reason in dead-letter replay
    await expect(
      replayDeadLetterAuthenticated(platformOpsToken, backend, {
        eventId: "ev-1",
        reason: "ok",
        untrustedOperatorId: "acc-forged-attacker",
      })
    ).rejects.toThrow(RpcAuthorizationError);

    // Non-recruiter cannot access recruiter API DTO; existing parent uses verified session actorId
    await expect(listRecruiterApplicationsApiDto(instAdminToken, backend)).rejects.toThrow(RpcAuthorizationError);
    await expect(listRecruiterInterviewsApiDto(instAdminToken, backend)).rejects.toThrow(RpcAuthorizationError);
    await redeemGuardianInviteAuthenticated(parentToken, backend, {
      studentEmail: "c2@inst2.edu",
      inviteCodeHash: "a".repeat(64),
      untrustedClaimedParentId: "acc-forged-parent",
    });
    await grantConsentAuthenticated(stuToken, backend, { studentId: "stu-1" });
    expect(calledOps).toEqual([
      "replay:acc-platform-ops",
      "reverse:acc-platform-ops",
      "withdraw:acc-stu-1",
      "redeem:acc-parent-1",
      "grant:acc-stu-1",
    ]);
  });
});

describe("[In-Memory Simulation] Atomic Reverse-Projection Commit & Boundary Failure Recovery", () => {
  it("rolls back completely on revision conflict or failure at any reverse-export write boundary and proves lossless parity", async () => {
    const db = buildRichTestDatabase();
    const store = createInMemoryRelationalStore(db, 101);
    await runCompleteBackfill(store.adapter, { mode: "apply" });

    // Inject verified DOB & second cross-institution child link for lossless archive verification
    const firstParent = store.tables.get("parents")![0];
    const secondStudent = store.tables.get("students")![1];
    store.tables.get("guardian_links")!.push({
      id: "gl-multi-2",
      institution_id: secondStudent.institution_id,
      parent_id: firstParent.id,
      student_id: secondStudent.id,
      link_role: "parent",
      verified_at: "2026-12-20T00:00:00.000Z",
      revoked_at: null,
    });
    store.tables.get("students")![0].dob_verified = true;
    store.tables.get("students")![0].date_of_birth = "2004-05-12";
    store.tables.get("students")![0].is_adult_eligible = true;
    store.tables.get("students")![0].consent_recruiter_discovery = true;

    const snapshot = store.toSnapshot("2026-12-26T00:00:00.000Z");

    // Simulate single atomic commit transaction across 4 boundary writes with injected rollback
    const createAtomicRollbackSimulator = (failAtBoundary?: "revision" | "guardian_archive" | "student_archive" | "phoenix_state" | "audit") => {
      let liveRev = 101;
      let guardianArchiveRows: unknown[] = [];
      let studentArchiveRows: unknown[] = [];
      let phoenixStateRev = 101;
      const auditRows: string[] = [];

      const reverseAdapter: ReverseExportAdapter = {
        async fetchConsistentSnapshot() {
          return snapshot;
        },
        async commitReverseProjectionAtomic(params) {
          // Stage uncommitted copies to mirror Postgres BEGIN ... ROLLBACK on failure
          const draftGuardian = [...params.guardianArchive];
          const draftStudent = [...params.studentArchive];
          if (failAtBoundary === "revision" || liveRev !== params.expectedRevision) {
            throw new Error("40001: Reverse projection revision conflict");
          }
          if (failAtBoundary === "guardian_archive") throw new Error("Injected failure on guardian_links_rollback_archive");
          if (failAtBoundary === "student_archive") throw new Error("Injected failure on student_rollback_archive");
          if (failAtBoundary === "phoenix_state") throw new Error("Injected failure on phoenix_state update");
          if (failAtBoundary === "audit") throw new Error("Injected failure on audit_logs append");

          guardianArchiveRows = draftGuardian;
          studentArchiveRows = draftStudent;
          phoenixStateRev = params.targetRevision;
          liveRev = params.targetRevision;
          auditRows.push("PHASE2_REVERSE_PROJECTION_COMMITTED");
          return { revision: params.targetRevision };
        },
      };

      return {
        reverseAdapter,
        inspectState: () => ({ liveRev, phoenixStateRev, guardianArchiveRows, studentArchiveRows, auditRows }),
      };
    };

    for (const boundary of ["revision", "guardian_archive", "student_archive", "phoenix_state", "audit"] as const) {
      const sim = createAtomicRollbackSimulator(boundary);
      await expect(
        runConsistentReverseExportWithAdapter(sim.reverseAdapter, {
          expectedRevision: 101,
          commit: true,
          actorAccountId: "adm-1",
          reason: "Rehearsal failure test",
        })
      ).rejects.toThrow();
      expect(sim.inspectState().guardianArchiveRows).toHaveLength(0);
      expect(sim.inspectState().studentArchiveRows).toHaveLength(0);
      expect(sim.inspectState().phoenixStateRev).toBe(101);
      expect(sim.inspectState().auditRows).toHaveLength(0);
    }

    // Successful commit writes all rollback archives & phoenix_state atomically
    const okSim = createAtomicRollbackSimulator();
    const okRes = await runConsistentReverseExportWithAdapter(okSim.reverseAdapter, {
      expectedRevision: 101,
      commit: true,
      actorAccountId: "adm-1",
      reason: "Clean rehearsal export",
    });
    expect(okSim.inspectState().phoenixStateRev).toBe(102);
    expect(okSim.inspectState().guardianArchiveRows.length).toBe(okRes.guardianLinksRollbackArchive.length);
    expect(okSim.inspectState().studentArchiveRows.length).toBe(okRes.studentRollbackArchive.length);
    expect(okSim.inspectState().auditRows).toEqual(["PHASE2_REVERSE_PROJECTION_COMMITTED"]);
    expect(computeAdultEligibilityFromDob("2008-12-26", true, "stage_4_graduation", new Date("2026-12-26T00:00:00Z"))).toBe(true);
    for (const [k, stats] of Object.entries(okRes.parityCounts)) {
      expect(stats.matched, `Parity mismatch on ${k}`).toBe(true);
    }
    const reversed = projectSnapshotToPhoenixDatabase(snapshot, 102);
    expect(reversed.phoenixDatabase.accounts.length).toBe(db.accounts.length);
  });
});
