import { beforeEach, describe, expect, it } from "vitest";
import { createCandidate, db, getCandidate, listAllHistory, resetDbForTests, setStatus, updateProgress, addMessage } from "@/lib/db";
import { boardColumn, enteredStageAt, funnel, stageIndex } from "@/lib/pipeline";
import type { Details } from "@/lib/validation";

function details(email: string): Details {
  return { fullName: "Asha Verma", email, phone: "9876543210", linkedin: "https://www.linkedin.com/in/asha", social: "https://www.instagram.com/brand", experience: "3–5", canJoinImmediately: true, consent: true };
}

describe("pipeline stages and funnel", () => {
  it("orders the five stages, with Selected past the last and old names mapped", () => {
    expect(stageIndex("Chat completed")).toBe(0);
    expect(stageIndex("Founder meeting")).toBe(4);
    expect(stageIndex("Selected")).toBe(5);
    expect(stageIndex("Rejected")).toBe(-1);
    expect(stageIndex("HR Conversation")).toBe(1);
    expect(stageIndex("Assignment Submitted")).toBe(2);
    expect(boardColumn("Cancelled: tab switching")).toBe("Chat completed");
    expect(boardColumn("Rejected")).toBeNull();
  });

  it("counts everyone who ever reached a stage, including those rejected later", () => {
    const cands = [
      { id: "a", status: "Founder meeting" as const, endedAt: "x" },
      { id: "b", status: "Rejected" as const, endedAt: "x" },
      { id: "c", status: "Chat completed" as const, endedAt: "x" },
      { id: "d", status: "In progress" as const, endedAt: null },
    ];
    const history = [
      { candidateId: "b", toStatus: "Screening call done" },
      { candidateId: "b", toStatus: "Interview / walkthrough" },
      { candidateId: "b", toStatus: "Rejected" },
    ];
    const { started, steps } = funnel(cands, history);
    expect(started).toBe(4);
    expect(steps.map((s) => s.reached)).toEqual([3, 2, 2, 1, 1]);
    expect(steps.map((s) => s.fromPrevious)).toEqual([null, 67, 100, 50, 100]);
  });

  it("dates a stage from the last move into it", () => {
    const c = { id: "a", status: "Shortlisted" as const, endedAt: "2026-01-01", createdAt: "2025-12-31" };
    const h = [
      { candidateId: "a", toStatus: "Shortlisted", createdAt: "2026-01-02" },
      { candidateId: "a", toStatus: "Screening call done", createdAt: "2026-01-03" },
      { candidateId: "a", toStatus: "Shortlisted", createdAt: "2026-01-04" },
    ];
    expect(enteredStageAt(c, h)).toBe("2026-01-04");
    expect(enteredStageAt({ ...c, status: "Chat completed" }, h)).toBe("2026-01-01");
  });
});

describe("candidates can never be deleted", () => {
  beforeEach(() => resetDbForTests());

  it("refuses to delete a real candidate or their chat", () => {
    const c = createCandidate(details("asha@gmail.com"), { userAgent: "test" });
    addMessage(c.id, "assistant", "Hi", "warmup");
    expect(() => db().prepare("DELETE FROM candidates WHERE id = ?").run(c.id)).toThrow(/never deleted/);
    expect(() => db().prepare("DELETE FROM candidates").run()).toThrow(/never deleted/);
    expect(() => db().prepare("DELETE FROM messages WHERE candidate_id = ?").run(c.id)).toThrow(/never deleted/);
    expect(getCandidate(c.id)).not.toBeNull();
  });

  it("still lets test data at example.com be cleaned up", () => {
    const c = createCandidate(details("probe@example.com"), { userAgent: "test" });
    addMessage(c.id, "assistant", "Hi", "warmup");
    db().prepare("DELETE FROM candidates WHERE id = ?").run(c.id);
    expect(getCandidate(c.id)).toBeNull();
  });

  it("records every pipeline move in the history", () => {
    const c = createCandidate(details("ravi@gmail.com"), { userAgent: "test" });
    updateProgress(c.id, { endedAt: new Date().toISOString() });
    setStatus(c.id, "Chat completed", "System");
    setStatus(c.id, "Screening call done", "Riya");
    setStatus(c.id, "Founder meeting", "Riya");
    expect(listAllHistory().map((h) => h.toStatus)).toEqual(["Chat completed", "Screening call done", "Founder meeting"]);
  });
});
