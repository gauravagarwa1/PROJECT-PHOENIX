import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  appendAuditLog,
  requireAuthenticatedActor,
  requireRole,
} from "@/lib/authorization";
import { issuePasswordResetForAccount } from "@/lib/passwordReset";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  writeServerDb,
} from "@/lib/serverDb";

export const dynamic = "force-dynamic";

const adminResetSchema = z.object({
  accountId: z.string().trim().min(1, "Account ID is required."),
});

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedActor(req);
  if (!auth.ok) return auth.response;

  const { actor, db } = auth.ctx;
  const roleErr = requireRole(actor, ["admin"]);
  if (roleErr) return roleErr;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Malformed JSON request body." },
      { status: 400 }
    );
  }

  const parsed = adminResetSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid account selection." },
      { status: 400 }
    );
  }

  const targetAccount = db.accounts.find((a) => a.id === parsed.data.accountId);
  if (!targetAccount || targetAccount.isActive === false) {
    return NextResponse.json(
      { ok: false, error: "Active account not found." },
      { status: 404 }
    );
  }

  if (targetAccount.isDemo) {
    return NextResponse.json(
      { ok: false, error: "Fixed demo sandbox accounts cannot have their password reset." },
      { status: 403 }
    );
  }

  const issued = issuePasswordResetForAccount(db, targetAccount, "admin_assisted");
  const nextDb = appendAuditLog(issued.nextDb, {
    actorUserId: actor.accountId,
    actorRole: actor.role,
    action: "ADMIN_ISSUED_PASSWORD_RESET",
    targetType: "account",
    targetId: targetAccount.id,
    metadata: { targetEmail: targetAccount.email },
  });

  try {
    await writeServerDb(nextDb);
  } catch (err) {
    if (
      err instanceof DatabaseConfigurationError ||
      err instanceof DatabasePersistenceError
    ) {
      return NextResponse.json({ ok: false, error: err.message }, { status: 503 });
    }
    return NextResponse.json(
      { ok: false, error: "Unable to store password reset token." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    resetPath: `/reset-password?token=${issued.rawToken}`,
    expiresAt: issued.record.expiresAt,
    accountEmail: targetAccount.email,
  });
}
