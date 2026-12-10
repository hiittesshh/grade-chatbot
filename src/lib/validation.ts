import { z } from "zod";

/** The role needs 2+ years, so the options start at 2. */
export const EXPERIENCE = ["2–3", "3–5", "5+"] as const;

/** Shown at the top of the details screen so people know before they fill anything in. */
export const REQUIREMENTS = ["2+ years of experience", "Can join immediately"] as const;

export const CONSENT_TEXT = "I agree to Grade storing and reviewing my answers for this hiring process.";
export const JOIN_TEXT = "I can join immediately";

export const BEFORE_YOU_START = [
  "Next, you'll have a chat with Grade's AI assistant. Our team reads every conversation.",
  "Stay on this page. Switching tabs or apps is logged. After 3 switches, the next one ends the chat.",
  "Pasting is turned off, so please type your own answers.",
] as const;

/** Longest message a candidate can send, in characters (about 120 words). */
export const MAX_MESSAGE_CHARS = 800;

export const LINKEDIN_ERROR = "Enter your LinkedIn profile link";

/**
 * The one LinkedIn rule, used by the server and the details screen.
 * Accepts a linkedin.com (or any *.linkedin.com) address with a path, with or without http(s)://.
 * Returns it as https://www.linkedin.com/<path> (no query, fragment or trailing slash), or null if it isn't one.
 */
export function normalizeLinkedin(input: string): string | null {
  const raw = input.trim();
  if (!raw || raw.length > 300 || /\s/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host !== "linkedin.com" && !host.endsWith(".linkedin.com")) return null;
  const pathname = url.pathname.replace(/\/+$/, "");
  if (pathname.length < 2) return null;
  return `https://www.linkedin.com${pathname}`;
}

/** Short form for display, e.g. "linkedin.com/in/priya-sharma". */
export function shortLinkedin(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "");
}

export const detailsSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your name").max(100),
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(200),
  phone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s-]/g, "").replace(/^(\+?91)(?=\d{10}$)/, ""))
    .pipe(z.string().regex(/^[6-9]\d{9}$/, "Enter a 10-digit mobile number")),
  linkedin: z
    .string()
    .trim()
    .max(300, LINKEDIN_ERROR)
    .transform((v, ctx) => {
      const url = normalizeLinkedin(v);
      if (!url) {
        ctx.addIssue({ code: "custom", message: LINKEDIN_ERROR });
        return z.NEVER;
      }
      return url;
    }),
  experience: z.enum(EXPERIENCE, { message: "Choose one" }),
  canJoinImmediately: z.literal(true, { message: "Required for this role" }),
  consent: z.literal(true, { message: "Please agree to continue" }),
});

export type Details = z.infer<typeof detailsSchema>;

/** Field errors keyed by field name, first message per field. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const k = issue.path.join(".");
    if (!(k in out)) out[k] = issue.message;
  }
  return out;
}

export const messageSchema = z.object({
  text: z.string().trim().min(1, "Type a reply first").max(MAX_MESSAGE_CHARS, "That's a bit long. Please keep it shorter."),
});
