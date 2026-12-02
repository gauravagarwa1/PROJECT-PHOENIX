import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { createSeedDatabase } from "@/data/seedDatabase";
import { getEligibleRecruiterCandidates } from "@/services/recommendationService";
import { PhoenixDatabase } from "@/types/phoenix";

export const dynamic = "force-dynamic";

export async function GET() {
  let db: PhoenixDatabase;
  try {
    const raw = await fs.readFile(
      path.join(process.env.VERCEL ? "/tmp" : process.cwd(), ".phoenix-data", "db.json"),
      "utf-8"
    );
    db = JSON.parse(raw) as PhoenixDatabase;
  } catch {
    db = createSeedDatabase();
  }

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
