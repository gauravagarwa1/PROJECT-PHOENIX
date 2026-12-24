import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/constants";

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
 * Redirects unauthenticated visitors away from protected portal pages to `/login`.
 * Full HMAC verification, revocation checks, and RBAC happen in server API handlers.
 */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  if (!isProtected) {
    return NextResponse.next();
  }

  const sessionCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionCookie || !sessionCookie.includes(".")) {
    const loginUrl = new URL("/login", req.url);
    loginUrl.searchParams.set("next", pathname);
    const res = NextResponse.redirect(loginUrl);
    res.headers.set("Cache-Control", "no-store, must-revalidate");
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
