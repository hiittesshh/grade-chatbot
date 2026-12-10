import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Cheap early redirect for /admin pages when there is no session cookie at all.
 * This is NOT the security boundary: every page, route handler and action
 * verifies the signed cookie itself via src/lib/auth.ts.
 */
const SESSION_COOKIE = "grade_hr_session";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === "/admin/login") return NextResponse.next();
  if (!request.cookies.has(SESSION_COOKIE)) {
    return NextResponse.redirect(new URL("/admin/login", request.url));
  }
  return NextResponse.next();
}

export const config = { matcher: ["/admin", "/admin/:path*"] };
