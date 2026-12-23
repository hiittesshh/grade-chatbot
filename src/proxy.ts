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
    // /s2 is the proxied Stage 2 app: non-page requests (APIs, uploads) get a 401 from the route handler itself.
    if (pathname.startsWith("/s2") && !(request.method === "GET" && (request.headers.get("accept") ?? "").includes("text/html"))) {
      return NextResponse.next();
    }
    return NextResponse.redirect(new URL("/admin/login", request.url));
  }
  return NextResponse.next();
}

export const config = { matcher: ["/admin", "/admin/:path*", "/s2", "/s2/:path*"] };
