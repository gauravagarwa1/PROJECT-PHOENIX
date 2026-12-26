import { NextResponse } from "next/server";
import { isDemoAuthEnabled } from "@/lib/auth";
import { readServerDb } from "@/lib/serverDb";

export const dynamic = "force-dynamic";

/**
 * Returns non-sensitive login page metadata (registered user count and
 * passwordless demo card labels only when demo mode is enabled).
 */
export async function GET() {
  const demoAuthEnabled = isDemoAuthEnabled();
  try {
    const db = await readServerDb();
    const demoAccounts = db.accounts.filter(
      (a) => a.isDemo || a.email.toLowerCase().endsWith("@phoenix.demo")
    );
    const registeredAccountsCount = Math.max(0, db.accounts.length - demoAccounts.length);

    return NextResponse.json({
      ok: true,
      demoAuthEnabled,
      registeredAccountsCount,
      demoCards: demoAuthEnabled
        ? demoAccounts.map((a) => ({
            id: a.id,
            role: a.role,
            email: a.email,
            name: a.name,
            title: a.title,
          }))
        : [],
    });
  } catch {
    return NextResponse.json({
      ok: false,
      demoAuthEnabled,
      registeredAccountsCount: 0,
      demoCards: [],
    });
  }
}
