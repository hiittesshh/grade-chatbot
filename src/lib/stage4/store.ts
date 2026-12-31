import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../db";
import type { ImageKind } from "./post-step";
import { pickVariants, type Variants } from "./script";

export type Session = {
  id: string;
  name: string;
  email: string;
  /** Indian mobile, 10 digits without +91; null for chats started before it was asked. */
  phone: string | null;
  createdAt: string;
  stepIndex: number;
  turnsInStep: number;
  ended: boolean;
  /** When the time limit runs out (epoch ms); null for chats started before there was a timer. */
  deadlineAt: number | null;
  /** The time limit ended this chat, not the candidate or the script. */
  timedOut: boolean;
  variants: Variants;
};
export type Message = {
  id: string;
  sessionId: string;
  role: "bot" | "candidate";
  text: string;
  createdAt: string;
  speaker: string;
  /** Path relative to DATA_DIR, set on candidate messages that carry an image. */
  imagePath: string | null;
  /** What that image is. Null on images sent outside the post step and on chats from before images were labelled. */
  imageKind: ImageKind | null;
  stepId: string | null;
};

let db: DatabaseSync | null = null;
let dbPath = "";

function open(): DatabaseSync {
  const file = path.join(DATA_DIR, "stage4.db");
  if (db && dbPath === file) return db;
  db?.close();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  dbPath = file;
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS s4_sessions (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, created_at TEXT NOT NULL,
      step_index INTEGER NOT NULL DEFAULT 0, turns_in_step INTEGER NOT NULL DEFAULT 0, ended INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS s4_messages (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES s4_sessions(id),
      role TEXT NOT NULL CHECK (role IN ('bot','candidate')), text TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS s4_messages_session ON s4_messages(session_id, created_at);
    CREATE TABLE IF NOT EXISTS studio_drafts (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES s4_sessions(id), n INTEGER NOT NULL,
      prompt TEXT NOT NULL, html TEXT NOT NULL, png_path TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE (session_id, n)
    );
  `);
  const cols = (db.prepare("PRAGMA table_info(s4_messages)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("speaker")) db.exec("ALTER TABLE s4_messages ADD COLUMN speaker TEXT NOT NULL DEFAULT 'assistant'");
  if (!cols.includes("step_id")) db.exec("ALTER TABLE s4_messages ADD COLUMN step_id TEXT");
  const scols = (db.prepare("PRAGMA table_info(s4_sessions)").all() as { name: string }[]).map((c) => c.name);
  if (!scols.includes("variants_json")) db.exec("ALTER TABLE s4_sessions ADD COLUMN variants_json TEXT");
  if (!scols.includes("phone")) db.exec("ALTER TABLE s4_sessions ADD COLUMN phone TEXT");
  if (!scols.includes("deadline_at")) db.exec("ALTER TABLE s4_sessions ADD COLUMN deadline_at INTEGER");
  if (!scols.includes("timed_out")) db.exec("ALTER TABLE s4_sessions ADD COLUMN timed_out INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("image_path")) db.exec("ALTER TABLE s4_messages ADD COLUMN image_path TEXT");
  if (!cols.includes("image_kind")) db.exec("ALTER TABLE s4_messages ADD COLUMN image_kind TEXT");
  return db;
}

type SessionRow = { id: string; name: string; email: string; phone: string | null; created_at: string; step_index: number; turns_in_step: number; ended: number; deadline_at: number | null; timed_out: number; variants_json: string | null };
const toSession = (r: SessionRow): Session => ({
  id: r.id, name: r.name, email: r.email, phone: r.phone ?? null, createdAt: r.created_at,
  stepIndex: r.step_index, turnsInStep: r.turns_in_step, ended: r.ended === 1,
  deadlineAt: r.deadline_at ?? null, timedOut: r.timed_out === 1,
  variants: r.variants_json ? (JSON.parse(r.variants_json) as Variants) : pickVariants(),
});

export const newId = () => randomBytes(9).toString("base64url");

/** Variants are drawn once per session and then stay fixed. */
export function createSession(name: string, email: string, variants: Variants = pickVariants(), phone: string | null = null): Session {
  const id = randomBytes(18).toString("base64url");
  const createdAt = new Date().toISOString();
  open().prepare("INSERT INTO s4_sessions (id, name, email, phone, created_at, variants_json) VALUES (?,?,?,?,?,?)").run(id, name, email, phone, createdAt, JSON.stringify(variants));
  return { id, name, email, phone, createdAt, stepIndex: 0, turnsInStep: 0, ended: false, deadlineAt: null, timedOut: false, variants };
}

export function setDeadline(id: string, at: number): void {
  open().prepare("UPDATE s4_sessions SET deadline_at = ? WHERE id = ?").run(at, id);
}

export function getSession(id: string): Session | null {
  const r = open().prepare("SELECT * FROM s4_sessions WHERE id = ?").get(id) as SessionRow | undefined;
  return r ? toSession(r) : null;
}

type MessageRow = { id: string; session_id: string; role: "bot" | "candidate"; text: string; created_at: string; speaker: string; image_path: string | null; image_kind: ImageKind | null; step_id: string | null };

export function listMessages(sessionId: string): Message[] {
  const rows = open()
    .prepare("SELECT * FROM s4_messages WHERE session_id = ? ORDER BY rowid")
    .all(sessionId) as MessageRow[];
  return rows.map((r) => ({ id: r.id, sessionId: r.session_id, role: r.role, text: r.text, createdAt: r.created_at, speaker: r.speaker, imagePath: r.image_path, imageKind: r.image_kind ?? null, stepId: r.step_id }));
}

/** Persist one turn atomically: an optional candidate message, the bot bubbles (one row each) and the new state. */
export function saveTurn(
  sessionId: string,
  candidate: { text: string; imagePath?: string | null; imageKind?: ImageKind | null; id?: string; stepId: string } | null,
  bubbles: { text: string; speaker: string }[],
  state: { stepIndex: number; turnsInStep: number; ended: boolean; timedOut?: boolean },
  botStepId: string,
): void {
  const d = open();
  const ins = d.prepare("INSERT INTO s4_messages (id, session_id, role, text, created_at, speaker, image_path, image_kind, step_id) VALUES (?,?,?,?,?,?,?,?,?)");
  d.exec("BEGIN");
  try {
    // Millisecond offsets keep the order stable when rows share a timestamp.
    let t = Date.now();
    const stamp = () => new Date(t++).toISOString();
    if (candidate) ins.run(candidate.id ?? newId(), sessionId, "candidate", candidate.text, stamp(), "assistant", candidate.imagePath ?? null, candidate.imageKind ?? null, candidate.stepId);
    for (const b of bubbles) ins.run(newId(), sessionId, "bot", b.text, stamp(), b.speaker, null, null, botStepId);
    d.prepare("UPDATE s4_sessions SET step_index = ?, turns_in_step = ?, ended = ?, timed_out = ? WHERE id = ?").run(
      state.stepIndex, state.turnsInStep, state.ended ? 1 : 0, state.timedOut ? 1 : 0, sessionId,
    );
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}

export function getMessage(sessionId: string, id: string): Message | null {
  return listMessages(sessionId).find((m) => m.id === id) ?? null;
}

// ---------------------------------------------------------------- post studio drafts

export type StudioDraft = { id: string; sessionId: string; n: number; prompt: string; html: string; pngPath: string; createdAt: string };
type DraftRow = { id: string; session_id: string; n: number; prompt: string; html: string; png_path: string; created_at: string };
const toDraft = (r: DraftRow): StudioDraft => ({ id: r.id, sessionId: r.session_id, n: r.n, prompt: r.prompt, html: r.html, pngPath: r.png_path, createdAt: r.created_at });

export function listDrafts(sessionId: string): StudioDraft[] {
  return (open().prepare("SELECT * FROM studio_drafts WHERE session_id = ? ORDER BY n").all(sessionId) as DraftRow[]).map(toDraft);
}

export function getDraft(sessionId: string, id: string): StudioDraft | null {
  const r = open().prepare("SELECT * FROM studio_drafts WHERE session_id = ? AND id = ?").get(sessionId, id) as DraftRow | undefined;
  return r ? toDraft(r) : null;
}

/** Only for chats from before 31 Dec 2026, when posts were designed in the chat. HR can still open those. */
export function addDraft(d: StudioDraft): void {
  open()
    .prepare("INSERT INTO studio_drafts (id, session_id, n, prompt, html, png_path, created_at) VALUES (?,?,?,?,?,?,?)")
    .run(d.id, d.sessionId, d.n, d.prompt, d.html, d.pngPath, d.createdAt);
}

// ---------------------------------------------------------------- read-only helpers for the HR view

export type SessionSummary = Session & {
  messageCount: number;
  candidateMessageCount: number;
  lastActivityAt: string;
  /** Candidate messages that carry the post (prompt screenshots are not counted). */
  imageCount: number;
  /** Text of the first candidate message that carries an image (tells studio from uploaded). */
  firstImageText: string | null;
  draftCount: number;
};

type SummaryRow = SessionRow & {
  message_count: number; candidate_count: number; last_at: string | null; image_count: number; first_image_text: string | null; draft_count: number;
};

/** Same rule as isPost() in post-step.ts. */
const IS_POST = "m.role = 'candidate' AND m.image_path IS NOT NULL AND (m.image_kind = 'post' OR (m.image_kind IS NULL AND (m.step_id IS NULL OR m.step_id = 'make_post')))";

/** Every session, newest first, with message counts. */
export function listSessionSummaries(): SessionSummary[] {
  const rows = open()
    .prepare(
      `SELECT s.*,
        (SELECT COUNT(*) FROM s4_messages m WHERE m.session_id = s.id) AS message_count,
        (SELECT COUNT(*) FROM s4_messages m WHERE m.session_id = s.id AND m.role = 'candidate') AS candidate_count,
        (SELECT MAX(m.created_at) FROM s4_messages m WHERE m.session_id = s.id) AS last_at,
        (SELECT COUNT(*) FROM s4_messages m WHERE m.session_id = s.id AND ${IS_POST}) AS image_count,
        (SELECT m.text FROM s4_messages m WHERE m.session_id = s.id AND ${IS_POST} ORDER BY m.rowid LIMIT 1) AS first_image_text,
        (SELECT COUNT(*) FROM studio_drafts d WHERE d.session_id = s.id) AS draft_count
       FROM s4_sessions s ORDER BY s.created_at DESC`,
    )
    .all() as SummaryRow[];
  return rows.map((r) => ({
    ...toSession(r),
    messageCount: r.message_count,
    candidateMessageCount: r.candidate_count,
    lastActivityAt: r.last_at ?? r.created_at,
    imageCount: r.image_count,
    firstImageText: r.first_image_text,
    draftCount: r.draft_count,
  }));
}

/** Test helper: close the handle so the DB file can be removed. */
export function closeStore(): void {
  db?.close();
  db = null;
  dbPath = "";
}

/** Every chat for one email (case-insensitive), newest first. Read-only. */
export function listSessionsByEmail(email: string): Session[] {
  const rows = open()
    .prepare("SELECT * FROM s4_sessions WHERE lower(trim(email)) = ? ORDER BY created_at DESC, rowid DESC")
    .all(email.trim().toLowerCase()) as SessionRow[];
  return rows.map(toSession);
}
