import { NextResponse } from "next/server";
import { readServerDb } from "@/lib/serverDb";
import { getEligibleRecruiterCandidates } from "@/services/recommendationService";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = await readServerDb();

  // Server-enforced privacy guardrail: never expose school-age minors or non-consenting adults
  const eligible = getEligibleRecruiterCandidates(db.students).map(
    ({ privateCounsellorNotes: _omitted, ...safeProfile }) => {
      void _omitted;
      return safeProfile;
    }
  );

  return NextResponse.json({
    ok: true,
    totalProfilesInEcosystem: db.students.length,
    eligibleConsentedAdultsCount: eligible.length,
    candidates: eligible,
  });
}
