import { endSession } from "@/lib/auth";

/**
 * Sign-out for the Stage 2 (Python) pages, which post a plain form here.
 * The session cookie is sameSite=lax, so a cross-site POST would carry it:
 * only accept the POST when Origin (or Referer) is this same host.
 */
export const dynamic = "force-dynamic";

function sameHost(request: Request): boolean {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const from = request.headers.get("origin") ?? request.headers.get("referer");
  if (!host || !from) return false;
  try {
    return new URL(from).host === host;
  } catch {
    return false;
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!sameHost(request)) return new Response("Forbidden", { status: 403 });
  await endSession();
  return new Response(null, { status: 303, headers: { location: "/admin/login" } });
}
