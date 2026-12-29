import { NextRequest, NextResponse } from "next/server";
import {
  appendAuditLog,
  canAccessStudentRecord,
  isSeedDemoProfileId,
  requireAuthenticatedActor,
  requireRole,
} from "@/lib/authorization";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  mutateServerDbWithConcurrency,
} from "@/lib/serverDb";
import { getEligibleRecruiterCandidates } from "@/services/recommendationService";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAuthenticatedActor(req);
  if (!auth.ok) return auth.response;

  const { actor } = auth.ctx;
  const roleErr = requireRole(actor, ["recruiter", "admin"]);
  if (roleErr) return roleErr;

  const isDemoActor = Boolean(
    actor.isDemo || actor.email.toLowerCase().endsWith("@phoenix.demo")
  );

  const mapSafeCandidates = (students: ReturnType<typeof getEligibleRecruiterCandidates>) =>
    students.map(
      ({
        privateCounsellorNotes: _omitted,
        email: _email,
        rollNumber: _rollNumber,
        parentId: _parent,
        guidanceReason: _guidance,
        dateOfBirth: _dob,
        dobVerified: _dobVer,
        ...safeProfile
      }) => {
        void _omitted;
        void _email;
        void _rollNumber;
        void _parent;
        void _guidance;
        void _dob;
        void _dobVer;
        return safeProfile;
      }
    );

  try {
    const tx = await mutateServerDbWithConcurrency((freshDb) => {
      const actorAccount = freshDb.accounts.find((a) => a.id === actor.accountId);
      const effectiveIsDemo = Boolean(isDemoActor || actorAccount?.isDemo);

      // Server-enforced privacy guardrail: never expose minors, unverified DOBs,
      // demo/seed profiles (to non-demo actors), cross-institution students (to non-demo admins),
      // DOB, or private fields.
      const eligible = mapSafeCandidates(
        getEligibleRecruiterCandidates(freshDb.students, {
          includeDemo: effectiveIsDemo,
        }).filter((s) => {
          if (!effectiveIsDemo) {
            if (isSeedDemoProfileId(s.id) || s.isDemo) return false;
            if (freshDb.accounts.some((a) => a.linkedProfileId === s.id && Boolean(a.isDemo))) {
              return false;
            }
          }
          if (actor.role === "admin") {
            return canAccessStudentRecord(actor, s, freshDb);
          }
          return true;
        })
      );

      const audited = appendAuditLog(freshDb, {
        actorUserId: actor.accountId,
        actorRole: actor.role,
        action: "RECRUITER_CANDIDATE_DISCOVERY",
        targetType: "candidate_pool",
        metadata: { returnedCount: eligible.length },
      });

      return { nextDb: audited, result: eligible };
    });

    return NextResponse.json({
      ok: true,
      eligibleConsentedAdultsCount: tx.result.length,
      candidates: tx.result,
    });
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
}
