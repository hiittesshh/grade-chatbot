import { describe, expect, it } from "vitest";
import { applySwitch, isCounted, notCountedReason } from "@/lib/tab-rule";
import { recommend, weightedScore } from "@/lib/evaluation/rubric";
import { quoteAppears } from "@/lib/evaluation/evaluate";
import { asksForLink, detailsSchema, isOnlyLinks, normalizeSocial, resumeKind, resumeLooksOk } from "@/lib/validation";

describe("tab-switch rule", () => {
  it("doesn't count an absence under 2 seconds, counts 2 seconds or more", () => {
    expect(isCounted("away", 1999)).toBe(false);
    expect(isCounted("away", 2000)).toBe(true);
    expect(applySwitch(0, "away", 1900)).toMatchObject({ count: 0, event: { counted: false } });
  });

  it("counts a reopen as one switch", () => {
    expect(applySwitch(1, "reopen", null)).toMatchObject({ count: 2, event: { counted: true, ms: null } });
  });

  it("keeps counting with no limit, no warning and no ending", () => {
    const tenth = applySwitch(9, "away", 14_000);
    expect(tenth).toEqual({ count: 10, event: expect.objectContaining({ counted: true, ms: 14_000 }) });
    expect(Object.keys(tenth).sort()).toEqual(["count", "event"]); // nothing for the candidate to see
  });

  it("logs but never counts a switch while a link is being asked for", () => {
    const free = applySwitch(3, "away", 60_000, undefined, true);
    expect(free).toMatchObject({ count: 3, event: { counted: false, ms: 60_000 } });
    expect(applySwitch(1, "reopen", null, undefined, true)).toMatchObject({ count: 1, event: { counted: false } });
    expect(notCountedReason(free.event)).toBe("while fetching a link");
    expect(notCountedReason(applySwitch(0, "away", 900).event)).toBe("under 2s");
  });
});

describe("social account, resume and link rules", () => {
  it("accepts the five sites and normalizes them", () => {
    expect(normalizeSocial("instagram.com/priya.creates/")).toBe("https://instagram.com/priya.creates");
    expect(normalizeSocial("https://www.reddit.com/r/IndiaInvestments")).toBe("https://www.reddit.com/r/IndiaInvestments");
    expect(normalizeSocial("youtube.com/@grade")).toBe("https://youtube.com/@grade");
    expect(normalizeSocial("https://youtu.be/abc123")).toBe("https://youtu.be/abc123");
    expect(normalizeSocial("https://m.facebook.com/profile.php?id=42#x")).toBe("https://m.facebook.com/profile.php?id=42");
    expect(normalizeSocial("linkedin.com/company/grade")).toBe("https://linkedin.com/company/grade");
  });

  it("rejects other sites, bare domains and look-alikes", () => {
    for (const v of ["", "priya", "instagram.com", "https://twitter.com/x", "https://instagram.com.evil.com/x", "https://evilinstagram.com/x", "javascript:alert(1)"]) {
      expect(normalizeSocial(v)).toBeNull();
    }
  });

  it("knows a resume by its first bytes, not its name", () => {
    const b = (...x: number[]) => new Uint8Array(x);
    expect(resumeKind(b(0x25, 0x50, 0x44, 0x46, 0x2d))).toBe("pdf");
    expect(resumeKind(b(0x50, 0x4b, 0x03, 0x04))).toBe("docx");
    expect(resumeKind(b(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1))).toBe("doc");
    expect(resumeKind(b(0x4d, 0x5a, 0x90, 0x00))).toBeNull(); // an .exe renamed to .pdf
    expect(resumeLooksOk("cv.PDF", 1000)).toBe(true);
    expect(resumeLooksOk("cv.png", 1000)).toBe(false);
    expect(resumeLooksOk("cv.pdf", 6 * 1024 * 1024)).toBe(false);
  });

  it("spots a request for links or proof of work", () => {
    expect(asksForLink("Got a link to something you've made like that?")).toBe(true);
    expect(asksForLink("Do you have any proof of work you'd like the team to see?")).toBe(true);
    expect(asksForLink("Is your LinkedIn up to date?")).toBe(false);
    expect(asksForLink("How would you tackle this?")).toBe(false);
  });

  it("lets only links through a paste", () => {
    expect(isOnlyLinks("https://example.com/reel/42")).toBe(true);
    expect(isOnlyLinks("behance.net/priya, https://youtu.be/x\nwww.site.in/work")).toBe(true);
    expect(isOnlyLinks("Here is my answer: https://example.com")).toBe(false);
    expect(isOnlyLinks("I would use Claude for the script")).toBe(false);
    expect(isOnlyLinks("")).toBe(false);
  });
});

describe("scoring maths", () => {
  it("weights 35/25/20/20", () => {
    expect(weightedScore({ reasoning: 4, ai: 2, growth: 2, finance: 2 })).toBe(2.7);
    expect(weightedScore({ reasoning: 3 })).toBeNull();
  });

  it("bands: a 4 in reasoning, AI or growth advances; otherwise by total", () => {
    expect(recommend({ reasoning: 1, ai: 4, growth: 1, finance: 1 })?.band).toBe("advance");
    expect(recommend({ reasoning: 1, ai: 2, growth: 2, finance: 4 })?.band).toBe("hold"); // 2.05: a finance 4 alone doesn't advance
    expect(recommend({ reasoning: 3, ai: 3, growth: 3, finance: 2 })?.band).toBe("advance"); // 2.8
    expect(recommend({ reasoning: 3, ai: 2, growth: 2, finance: 2 })?.band).toBe("judgment"); // 2.35
    expect(recommend({ reasoning: 2, ai: 2, growth: 2, finance: 2 })?.band).toBe("hold"); // 2.0
  });
});

describe("quote check", () => {
  const said = "I think the gift feels like a trap. Students won't invest ₹100 just to unlock it.";
  it("accepts exact quotes, ignoring case, curly quotes and spacing", () => {
    expect(quoteAppears("the gift feels like a trap", said)).toBe(true);
    expect(quoteAppears("Students won’t   invest ₹100", said)).toBe(true);
    expect(quoteAppears("the gift feels ... just to unlock it", said)).toBe(true);
  });
  it("rejects made-up quotes", () => {
    expect(quoteAppears("the referral loop is broken", said)).toBe(false);
    expect(quoteAppears("", said)).toBe(false);
  });
});

describe("details form", () => {
  const ok = { fullName: "Priya Sharma", email: "Priya@Example.com", phone: "+91 98765 43210", linkedin: "linkedin.com/in/priya-sharma", social: "instagram.com/priya.creates", experience: "3–5", canJoinImmediately: true, consent: true };
  it("accepts a valid form and cleans the phone and email", () => {
    const r = detailsSchema.parse(ok);
    expect(r.phone).toBe("9876543210");
    expect(r.email).toBe("priya@example.com");
  });
  it("rejects a 9-digit number, under 2 years, and an unticked joining box", () => {
    expect(detailsSchema.safeParse({ ...ok, phone: "987654321" }).success).toBe(false);
    expect(detailsSchema.safeParse({ ...ok, experience: "0–2" }).success).toBe(false);
    expect(detailsSchema.safeParse({ ...ok, canJoinImmediately: false }).success).toBe(false);
  });
  it("normalises LinkedIn links and rejects anything else", () => {
    const li = (v: string) => detailsSchema.safeParse({ ...ok, linkedin: v });
    for (const v of ["linkedin.com/in/priya-sharma", "www.linkedin.com/in/priya-sharma", " https://in.linkedin.com/in/priya-sharma/?x=1 "]) {
      const r = li(v);
      expect(r.success && r.data.linkedin).toBe("https://www.linkedin.com/in/priya-sharma");
    }
    for (const v of ["", "priya", "https://google.com", "https://linkedin.com", "https://evil-linkedin.com/in/x", "https://linkedin.com.evil.com/in/x", "ftp://linkedin.com/in/x"]) {
      expect(li(v).success).toBe(false);
    }
  });
});
