import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/constants";
import { verifySessionTokenEdge } from "@/lib/edgeAuth";

const PROTECTED_PREFIXES = [
  "/student",
  "/teacher",
  "/parent",
  "/counsellor",
  "/admin",
  "/recruiter",
];

/**
 * Edge middleware route guard:
 * Verifies signed HMAC session cookie (`phoenix_session`) and expiration at the Edge
 * before redirecting unauthenticated or expired visitors to `/login`.
 * Full revocation, account status, password generation, and RBAC checks run in server APIs.
 */
export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  if (!isProtected) {
    return NextResponse.next();
  }

  const sessionCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const secret = process.env.PHOENIX_AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  const isProd = process.env.NODE_ENV === "production";

  const verified = await verifySessionTokenEdge(sessionCookie, secret, isProd);
  if (!verified) {
    const loginUrl = new URL("/login", req.url);
    loginUrl.searchParams.set("next", pathname);
    const res = NextResponse.redirect(loginUrl);
    res.headers.set("Cache-Control", "no-store, must-revalidate");
    if (sessionCookie) {
      res.cookies.set(SESSION_COOKIE_NAME, "", {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 0,
      });
    }
    return res;
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/student/:path*",
    "/teacher/:path*",
    "/parent/:path*",
    "/counsellor/:path*",
    "/admin/:path*",
    "/recruiter/:path*",
  ],
};
