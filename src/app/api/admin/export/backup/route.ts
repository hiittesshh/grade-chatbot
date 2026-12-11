import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * HR only: the whole database as one file (every candidate, chat, score, note and stage change).
 * VACUUM INTO writes a consistent copy even while chats are running. Resume files aren't inside it.
 */
export async function GET() {
  if (!(await getSession())) return Response.json({ error: "Sign in first" }, { status: 401 });

  const file = path.join(tmpdir(), `grade-backup-${randomUUID()}.db`);
  try {
    db().prepare("VACUUM INTO ?").run(file);
    const bytes = await readFile(file);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/vnd.sqlite3",
        "Content-Disposition": `attachment; filename="grade-backup-${stamp}.db"`,
        "Cache-Control": "private, no-store",
      },
    });
  } finally {
    await rm(file, { force: true });
  }
}
