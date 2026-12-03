import { NextRequest, NextResponse } from "next/server";
import {
  readServerDb,
  resetServerDb,
  sanitizeDatabaseForClient,
  writeServerDb,
} from "@/lib/serverDb";
import { PhoenixDatabase } from "@/types/phoenix";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = await readServerDb();
  return NextResponse.json({
    ok: true,
    revision: db.revision ?? 1,
    db: sanitizeDatabaseForClient(db),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { action?: string; db?: PhoenixDatabase };
    if (body.action === "reset") {
      const fresh = await resetServerDb();
      return NextResponse.json({ ok: true, db: sanitizeDatabaseForClient(fresh) });
    }
    if (
      body.db &&
      typeof body.db.version === "number" &&
      Array.isArray(body.db.students) &&
      Array.isArray(body.db.projects)
    ) {
      // Preserve server-side password hashes & passwords so sanitized client state never wipes auth secrets
      const currentServerDb = await readServerDb();
      const serverAccountMap = new Map(
        currentServerDb.accounts.map((a) => [a.id, a])
      );
      const mergedAccounts = body.db.accounts.map((clientAcc) => {
        const srv = serverAccountMap.get(clientAcc.id);
        return {
          ...clientAcc,
          passwordHash: srv?.passwordHash ?? clientAcc.passwordHash,
          password: srv?.password ?? clientAcc.password,
        };
      });

      const saved = await writeServerDb({
        ...body.db,
        accounts: mergedAccounts,
      });

      return NextResponse.json({
        ok: true,
        revision: saved.revision,
        db: sanitizeDatabaseForClient(saved),
      });
    }
    return NextResponse.json(
      { ok: false, error: "Invalid PhoenixDatabase payload" },
      { status: 400 }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "Malformed JSON request" },
      { status: 400 }
    );
  }
}
