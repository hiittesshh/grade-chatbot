import type { NextRequest } from "next/server";
import { createCandidate, DuplicateEmailError, saveResume } from "@/lib/db";
import { detailsSchema, fieldErrors, RESUME_ERROR, RESUME_MAX_BYTES, RESUME_MISSING, resumeKind } from "@/lib/validation";

export const runtime = "nodejs";

type Resume = { bytes: Uint8Array; ext: string; name: string };

/** The details screen posts here as a form with the resume file. Creates the candidate and their chat. */
export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  let resume: Resume | null = null;
  try {
    if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      const form = await request.formData();
      const text = (k: string) => (typeof form.get(k) === "string" ? (form.get(k) as string) : "");
      body = {
        fullName: text("fullName"),
        email: text("email"),
        phone: text("phone"),
        linkedin: text("linkedin"),
        social: text("social"),
        experience: text("experience"),
        canJoinImmediately: text("canJoinImmediately") === "true",
        consent: text("consent") === "true",
      };
      const file = form.get("resume");
      if (file instanceof File && file.size > 0) {
        const bytes = file.size <= RESUME_MAX_BYTES ? new Uint8Array(await file.arrayBuffer()) : null;
        const kind = bytes && resumeKind(bytes.subarray(0, 8));
        if (!bytes || !kind) {
          return Response.json({ error: "Please check the highlighted fields.", fieldErrors: { resume: RESUME_ERROR } }, { status: 400 });
        }
        resume = { bytes, ext: kind, name: file.name };
      }
    } else {
      return Response.json({ error: "Please fill in the form again, with your resume." }, { status: 415 });
    }
  } catch {
    return Response.json({ error: "We couldn't read that. Please try again." }, { status: 400 });
  }

  // The resume is required: report it together with any other field problems.
  const parsed = detailsSchema.safeParse(body);
  if (!parsed.success || !resume) {
    const errors: Record<string, string> = parsed.success ? {} : fieldErrors(parsed.error);
    if (!resume) errors.resume = RESUME_MISSING;
    return Response.json({ error: "Please check the highlighted fields.", fieldErrors: errors }, { status: 400 });
  }
  try {
    const c = createCandidate(parsed.data, { userAgent: request.headers.get("user-agent") ?? "" });
    saveResume(c.id, resume.bytes, resume.ext, resume.name);
    return Response.json({ id: c.id });
  } catch (e) {
    if (e instanceof DuplicateEmailError) {
      const msg = "This email has already been used for a chat. If you got cut off, open the chat again from the same browser.";
      return Response.json({ error: msg, fieldErrors: { email: msg } }, { status: 409 });
    }
    throw e;
  }
}
