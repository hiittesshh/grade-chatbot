import { describe, expect, it } from "vitest";
import { applySwitch, isCounted } from "@/lib/tab-rule";
import { recommend, weightedScore } from "@/lib/evaluation/rubric";
import { quoteAppears } from "@/lib/evaluation/evaluate";
import { detailsSchema } from "@/lib/validation";

describe("tab-switch rule", () => {
  it("doesn't count an absence under 2 seconds, counts 2 seconds or more", () => {
    expect(isCounted("away", 1999)).toBe(false);
    expect(isCounted("away", 2000)).toBe(true);
    expect(applySwitch(0, "away", 1900)).toMatchObject({ count: 0, cancels: false, notice: null, event: { counted: false } });
  });

  it("counts a reopen as one switch", () => {
    expect(applySwitch(1, "reopen", null)).toMatchObject({ count: 2, cancels: false, event: { counted: true, ms: null } });
  });

  it("warns on the 3rd and ends the chat on the 4th", () => {
    expect(applySwitch(0, "away", 14_000).notice).toBe("You left this page for 14 seconds. That's 1 of 3.");
    expect(applySwitch(2, "away", 5000).notice).toMatch(/3 of 3\. Leaving again will end the chat/);
    const fourth = applySwitch(3, "away", 5000);
    expect(fourth.cancels).toBe(true);
    expect(fourth.notice).toMatch(/This chat has ended/);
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
  const ok = { fullName: "Priya Sharma", email: "Priya@Example.com", phone: "+91 98765 43210", linkedin: "linkedin.com/in/priya-sharma", experience: "3–5", canJoinImmediately: true, consent: true };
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
