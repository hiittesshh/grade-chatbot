"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authConfigured, checkPassword, endSession, requireSession, startSession } from "@/lib/auth";
import { addNote, getCandidate, saveHrScore, setStatus } from "@/lib/db";
import { runEvaluation } from "@/lib/evaluation/run";
import { HR_STATUSES } from "@/lib/statuses";

export type ActionState = { ok?: boolean; error?: string; message?: string; nonce?: number };

// ---------- Login ----------

const MAX_FAILS = 5;
const WINDOW_MS = 15 * 60_000;
const g = globalThis as unknown as { __gradeLoginFails?: Map<string, number[]> };
const fails = (g.__gradeLoginFails ??= new Map<string, number[]>());

function recentFails(ip: string): number[] {
  const cutoff = Date.now() - WINDOW_MS;
  const list = (fails.get(ip) ?? []).filter((t) => t > cutoff);
  if (list.length) fails.set(ip, list);
  else fails.delete(ip);
  return list;
}

const loginSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Enter your name")
    .max(60, "Name is too long")
    .refine((v) => !/[\u0000-\u001f\u007f<>]/.test(v), "Name contains invalid characters"),
  password: z.string().min(1).max(200),
});

export async function loginAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!authConfigured()) return { error: "Sign-in is not set up on this server." };
  const h = await headers();
  const ip = (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "local").trim();

  if (recentFails(ip).length >= MAX_FAILS) {
    return { error: "Too many tries. Please wait 15 minutes and try again." };
  }
  const parsed = loginSchema.safeParse({ name: formData.get("name"), password: formData.get("password") });
  if (!parsed.success) {
    const nameIssue = parsed.error.issues.find((i) => i.path[0] === "name");
    return { error: nameIssue ? nameIssue.message : "Enter your name and password." };
  }
  if (!checkPassword(parsed.data.password)) {
    fails.set(ip, [...recentFails(ip), Date.now()]);
    return { error: "Wrong name or password." };
  }
  fails.delete(ip);
  await startSession(parsed.data.name);
  redirect("/s2/");
}

export async function logoutAction(): Promise<void> {
  await endSession();
  redirect("/admin/login");
}

// ---------- Candidate actions ----------

const idSchema = z.string().min(8).max(64).regex(/^[A-Za-z0-9-]+$/);
const score = z.coerce.number().int().min(1).max(4);

function refresh(id: string) {
  revalidatePath(`/admin/candidates/${id}`);
  revalidatePath("/admin/stage1");
  revalidatePath("/admin");
  revalidatePath("/admin/pipeline");
}

export async function saveScoreAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const id = idSchema.safeParse(formData.get("candidateId"));
  if (!id.success || !getCandidate(id.data)) return { error: "Candidate not found." };

  const parsed = z
    .object({ reasoning: score, ai: score, growth: score, finance: score })
    .safeParse({
      reasoning: formData.get("reasoning"),
      ai: formData.get("ai"),
      growth: formData.get("growth"),
      finance: formData.get("finance"),
    });
  if (!parsed.success) return { error: "Pick a score from 1 to 4 for all four." };

  saveHrScore(id.data, session.reviewer, parsed.data);
  refresh(id.data);
  return { ok: true, message: "Score saved.", nonce: Date.now() };
}

const statusSchema = z.object({
  status: z.enum(HR_STATUSES as [string, ...string[]]),
  reason: z.string().trim().max(300),
});

export async function changeStatusAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const id = idSchema.safeParse(formData.get("candidateId"));
  if (!id.success || !getCandidate(id.data)) return { error: "Candidate not found." };

  const parsed = statusSchema.safeParse({ status: formData.get("status"), reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { error: "Choose a stage from the list. Reasons can be up to 300 characters." };
  const { status, reason } = parsed.data;
  if (status === "Rejected" && !reason) return { error: "Add a one-line reason to reject." };

  setStatus(id.data, status as (typeof HR_STATUSES)[number], session.reviewer, reason);
  refresh(id.data);
  return { ok: true, message: `Moved to ${status}.`, nonce: Date.now() };
}

const moveSchema = z.object({
  id: idSchema,
  to: z.enum(HR_STATUSES as [string, ...string[]]),
  reason: z.string().trim().max(300),
});

/** Called by the pipeline board when a card is dropped or moved from its menu. */
export async function moveStageAction(candidateId: string, to: string, reason = ""): Promise<ActionState> {
  const session = await requireSession();
  const parsed = moveSchema.safeParse({ id: candidateId, to, reason });
  if (!parsed.success) return { error: "That stage isn't one of the pipeline stages." };
  const c = getCandidate(parsed.data.id);
  if (!c) return { error: "Candidate not found." };
  if (!c.endedAt) return { error: `${c.fullName} hasn't finished the chat yet.` };
  if (parsed.data.to === "Rejected" && !parsed.data.reason) return { error: "Add a one-line reason to reject." };

  setStatus(c.id, parsed.data.to as (typeof HR_STATUSES)[number], session.reviewer, parsed.data.reason);
  refresh(c.id);
  return { ok: true, message: `${c.fullName} moved to ${parsed.data.to}.`, nonce: Date.now() };
}

const noteSchema =z.string().trim().min(1, "Write a note first.").max(2000, "Notes can be up to 2000 characters.");

export async function addNoteAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const id = idSchema.safeParse(formData.get("candidateId"));
  if (!id.success || !getCandidate(id.data)) return { error: "Candidate not found." };
  const body = noteSchema.safeParse(formData.get("body"));
  if (!body.success) return { error: body.error.issues[0]?.message ?? "That note isn't valid." };
  addNote(id.data, session.reviewer, body.data);
  refresh(id.data);
  return { ok: true, message: "Note added.", nonce: Date.now() };
}

/** Drafts the AI evaluation again. Takes a while, so the button shows progress. */
export async function rerunEvaluationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireSession();
  const id = idSchema.safeParse(formData.get("candidateId"));
  const c = id.success ? getCandidate(id.data) : null;
  if (!c) return { error: "Candidate not found." };
  if (!c.endedAt) return { error: "The chat is still in progress." };
  await runEvaluation(c.id, { force: true });
  refresh(c.id);
  return { ok: true, message: "Draft requested.", nonce: Date.now() };
}
