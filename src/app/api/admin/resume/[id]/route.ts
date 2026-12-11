import { readFile } from "node:fs/promises";
import path from "node:path";
import type { NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { getCandidate, RESUME_DIR } from "@/lib/db";

export const runtime = "nodejs";

const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

/** HR only: downloads a candidate's resume. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/admin/resume/[id]">) {
  if (!(await getSession())) return Response.json({ error: "Sign in first" }, { status: 401 });
  const { id } = await ctx.params;
  const c = /^[A-Za-z0-9-]{8,64}$/.test(id) ? getCandidate(id) : null;
  if (!c?.resumeFile) return Response.json({ error: "No resume" }, { status: 404 });

  const ext = path.extname(c.resumeFile).slice(1);
  let bytes: Buffer;
  try {
    bytes = await readFile(path.join(RESUME_DIR, path.basename(c.resumeFile)));
  } catch {
    return Response.json({ error: "The resume file is missing" }, { status: 404 });
  }
  // Download under the candidate's name, never the uploaded name as-is (it could hold anything).
  const safeName = `${c.fullName.replace(/[^A-Za-z0-9 ]+/g, "").trim().replace(/\s+/g, "-") || "candidate"}-resume.${ext}`;
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": TYPES[ext] ?? "application/octet-stream",
      "Content-Disposition": `attachment; filename="${safeName}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
