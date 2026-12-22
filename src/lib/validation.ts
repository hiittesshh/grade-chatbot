import { z } from "zod";

/** The role needs 2+ years, so the options start at 2. */
export const EXPERIENCE = ["2–3", "3–5", "5+"] as const;

/** Shown at the top of the details screen so people know before they fill anything in. */
export const REQUIREMENTS = ["2+ years of experience", "Can join immediately"] as const;

export const CONSENT_TEXT = "I agree to Grade storing and reviewing my answers for this hiring process.";
export const JOIN_TEXT = "I can join immediately";

export const BEFORE_YOU_START = [
  "Next, you'll have a chat with Grade's AI assistant. Our team reads every conversation.",
  "Please stay on this page during the chat. Switching tabs or apps is recorded and shared with our team.",
  "Pasting is turned off, so please type your own answers. When we ask for a link, you can switch tabs and paste it.",
] as const;

/** Longest message a candidate can send, in characters (about 120 words). */
export const MAX_MESSAGE_CHARS = 800;

export const LINKEDIN_ERROR = "Enter a valid link";
export const SOCIAL_ERROR = "Enter an Instagram, Reddit, YouTube, LinkedIn or Facebook link";

/** Sites accepted for "a brand account you manage". Subdomains (www., m.) count too. */
export const SOCIAL_SITES = ["instagram.com", "reddit.com", "youtube.com", "youtu.be", "linkedin.com", "facebook.com", "fb.com"] as const;

/**
 * Parses a web address typed with or without http(s)://. Returns the URL when its site is one of `sites`
 * (or a subdomain of one) and it has a path, or null.
 */
function parseSiteUrl(input: string, sites: readonly string[]): URL | null {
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
  if (!sites.some((s) => host === s || host.endsWith(`.${s}`))) return null;
  if (url.pathname.replace(/\/+$/, "").length < 2) return null;
  return url;
}

/**
 * The one LinkedIn rule, used by the server and the details screen.
 * Returns the address as https://www.linkedin.com/<path> (no query, fragment or trailing slash), or null if it isn't one.
 */
export function normalizeLinkedin(input: string): string | null {
  const url = parseSiteUrl(input, ["linkedin.com"]);
  return url ? `https://www.linkedin.com${url.pathname.replace(/\/+$/, "")}` : null;
}

/**
 * The social account rule: an Instagram, Reddit, YouTube, LinkedIn or Facebook address with a path.
 * Keeps the query, which some sites need (facebook.com/profile.php?id=…); drops the fragment.
 */
export function normalizeSocial(input: string): string | null {
  const url = parseSiteUrl(input, SOCIAL_SITES);
  if (!url) return null;
  return `https://${url.hostname.toLowerCase()}${url.pathname.replace(/\/+$/, "")}${url.search}`;
}

/** Short form for display, e.g. "linkedin.com/in/priya-sharma". */
export function shortLinkedin(url: string): string {
  return url.replace(/^https?:\/\/(www\.|m\.)?/i, "").replace(/\/+$/, "");
}

// ---------- Resume ----------

export const RESUME_MAX_BYTES = 5 * 1024 * 1024;
export const RESUME_ACCEPT = ".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const RESUME_ERROR = "Upload a PDF or Word file up to 5 MB";
export const RESUME_MISSING = "Upload your resume";
export type ResumeKind = "pdf" | "docx" | "doc";

/** What the file really is, from its first bytes (not its name), or null if it isn't a PDF or Word file. */
export function resumeKind(head: Uint8Array): ResumeKind | null {
  const starts = (...b: number[]) => b.every((x, i) => head[i] === x);
  if (starts(0x25, 0x50, 0x44, 0x46)) return "pdf"; // %PDF
  if (starts(0x50, 0x4b, 0x03, 0x04)) return "docx"; // zip container
  if (starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return "doc"; // old Word
  return null;
}

/** The details screen's quick check on a picked file, before upload. The server checks the bytes again. */
export function resumeLooksOk(name: string, size: number): boolean {
  return /\.(pdf|docx?)$/i.test(name) && size > 0 && size <= RESUME_MAX_BYTES;
}

// ---------- Screenshots in the chat ----------

export const SCREENSHOT_MAX_BYTES = 8 * 1024 * 1024;
export const SCREENSHOT_ACCEPT = "image/png,image/jpeg,image/webp";
export const SCREENSHOT_ERROR = "Please share a PNG, JPG or WebP image up to 8 MB.";
/** The candidate's message when they send a screenshot without typing anything. */
export const SCREENSHOT_TEXT = "(Shared a screenshot)";
export type ScreenshotKind = "png" | "jpg" | "webp";

/** What the image really is, from its first bytes (not its name), or null if it isn't a PNG, JPG or WebP. */
export function screenshotKind(head: Uint8Array): ScreenshotKind | null {
  const starts = (...b: number[]) => b.every((x, i) => head[i] === x);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (starts(0xff, 0xd8, 0xff)) return "jpg";
  if (starts(0x52, 0x49, 0x46, 0x46) && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50) return "webp"; // RIFF....WEBP
  return null;
}

/** True when the interviewer's message asks for a screenshot. While it's open, the chat offers an image upload. */
export function asksForScreenshot(text: string): boolean {
  return /\b(screenshots?|screen ?grabs?|screen ?shots?)\b/i.test(text);
}

// ---------- Links in the chat ----------

/**
 * True when the interviewer's message asks for a link or proof of work. While that question is open,
 * tab switches don't count and links can be pasted, so candidates can go and fetch them.
 */
export function asksForLink(text: string): boolean {
  return /\b(links?|url|portfolio|proof of work)\b/i.test(text);
}

/** True when pasted text is only web addresses (separated by spaces, commas or new lines). */
export function isOnlyLinks(text: string): boolean {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  if (!parts.length || text.length > 1000) return false;
  return parts.every((p) => /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?([/?#]\S*)?$/i.test(p));
}

export const detailsSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your name").max(100),
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(200),
  phone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s-]/g, "").replace(/^(\+?91)(?=\d{10}$)/, ""))
    .pipe(z.string().regex(/^[6-9]\d{9}$/, "Enter 10 digits")),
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
  social: z
    .string()
    .trim()
    .max(300, SOCIAL_ERROR)
    .transform((v, ctx) => {
      const url = normalizeSocial(v);
      if (!url) {
        ctx.addIssue({ code: "custom", message: SOCIAL_ERROR });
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
