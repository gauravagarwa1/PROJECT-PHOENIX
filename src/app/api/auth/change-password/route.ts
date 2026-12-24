import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  hashPassword,
  validatePasswordStrength,
  verifyPassword,
} from "@/lib/auth";
import { appendAuditLog, requireAuthenticatedActor } from "@/lib/authorization";
import {
  DatabaseConfigurationError,
  DatabasePersistenceError,
  writeServerDb,
} from "@/lib/serverDb";

export const dynamic = "force-dynamic";

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required."),
  newPassword: z.string().min(8, "New password must be at least 8 characters."),
});

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedActor(req);
  if (!auth.ok) return auth.response;

  const { actor, db } = auth.ctx;
  if (actor.isDemo) {
    return NextResponse.json(
      {
        ok: false,
        error: "Shared demo sandbox accounts keep fixed credentials. Register a personal account to manage your own password.",
      },
      { status: 403 }
    );
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Malformed JSON request body." },
      { status: 400 }
    );
  }

  const parsed = changePasswordSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid password payload." },
      { status: 400 }
    );
  }

  const account = db.accounts.find((a) => a.id === actor.accountId && a.isActive !== false);
  if (!account) {
    return NextResponse.json(
      { ok: false, error: "Account not found." },
      { status: 404 }
    );
  }

  const currentValid = account.passwordHash
    ? verifyPassword(parsed.data.currentPassword, account.passwordHash)
    : Boolean(account.password && account.password === parsed.data.currentPassword);

  if (!currentValid) {
    return NextResponse.json(
      { ok: false, error: "Current password is incorrect." },
      { status: 401 }
    );
  }

  const strength = validatePasswordStrength(parsed.data.newPassword);
  if (!strength.valid) {
    return NextResponse.json(
      { ok: false, error: strength.message },
      { status: 400 }
    );
  }

  const nextHash = hashPassword(parsed.data.newPassword);
  const nextAccounts = db.accounts.map((a) => {
    if (a.id !== account.id) return a;
    const { password: _legacy, ...rest } = a;
    void _legacy;
    return { ...rest, passwordHash: nextHash };
  });

  const nextDb = appendAuditLog(
    { ...db, accounts: nextAccounts },
    {
      actorUserId: actor.accountId,
      actorRole: actor.role,
      action: "AUTH_PASSWORD_CHANGED",
      targetType: "account",
      targetId: actor.accountId,
    }
  );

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
      { ok: false, error: "Unable to save updated password." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    message: "Your password has been updated successfully.",
  });
}
