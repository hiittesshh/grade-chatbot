import { readFile } from "node:fs/promises";
import path from "node:path";
import type { NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { SCREENSHOT_DIR } from "@/lib/db";

export const runtime = "nodejs";

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

/** HR only: shows a screenshot a candidate shared in the chat. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/admin/screenshot/[file]">) {
  if (!(await getSession())) return Response.json({ error: "Sign in first" }, { status: 401 });
  const { file } = await ctx.params;
  // Only names this app writes: <candidate id>-<uuid>.<png|jpg|webp>. Nothing else is ever read.
  const m = /^[A-Za-z0-9-]{8,64}-[0-9a-f-]{36}\.(png|jpg|webp)$/.exec(file);
  if (!m) return Response.json({ error: "Not found" }, { status: 404 });
  let bytes: Buffer;
  try {
    bytes = await readFile(path.join(SCREENSHOT_DIR, path.basename(file)));
  } catch {
    return Response.json({ error: "The screenshot file is missing" }, { status: 404 });
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": TYPES[m[1]],
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'",
    },
  });
}
