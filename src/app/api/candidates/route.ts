import { NextRequest, NextResponse } from "next/server";
import {
  appendAuditLog,
  requireAuthenticatedActor,
  requireRole,
} from "@/lib/authorization";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  writeServerDb,
} from "@/lib/serverDb";
import { getEligibleRecruiterCandidates } from "@/services/recommendationService";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAuthenticatedActor(req);
  if (!auth.ok) return auth.response;

  const { actor, db } = auth.ctx;
  const roleErr = requireRole(actor, ["recruiter", "admin"]);
  if (roleErr) return roleErr;

  // Server-enforced privacy guardrail: never expose school-age minors or non-consenting adults
  const eligible = getEligibleRecruiterCandidates(db.students).map(
    ({
      privateCounsellorNotes: _omitted,
      email: _email,
      rollNumber: _rollNumber,
      parentId: _parent,
      guidanceReason: _guidance,
      ...safeProfile
    }) => {
      void _omitted;
      void _email;
      void _rollNumber;
      void _parent;
      void _guidance;
      return safeProfile;
    }
  );

  try {
    const audited = appendAuditLog(db, {
      actorUserId: actor.accountId,
      actorRole: actor.role,
      action: "RECRUITER_CANDIDATE_DISCOVERY",
      targetType: "candidate_pool",
      metadata: { returnedCount: eligible.length },
    });
    await writeServerDb(audited);
  } catch (err) {
    if (
      err instanceof DatabaseConfigurationError ||
      err instanceof DatabasePersistenceError
    ) {
      return NextResponse.json({ ok: false, error: err.message }, { status: 503 });
    }
    return NextResponse.json(
      { ok: false, error: "Unable to record discovery audit event." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    eligibleConsentedAdultsCount: eligible.length,
    candidates: eligible,
  });
}
