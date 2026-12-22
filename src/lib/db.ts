import "server-only";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { LEGACY_STATUS, type Status } from "./statuses";
import type { Details } from "./validation";
import type { SwitchEvent } from "./tab-rule";
import type { CriterionKey } from "./evaluation/rubric";
import type { TopicKey } from "./interview/script";

/**
 * Where the database and resumes live. DATA_DIR wins; on Railway with a volume attached, the volume
 * (RAILWAY_VOLUME_MOUNT_PATH) is the default, so data survives deploys even if DATA_DIR is missing.
 */
export const DATA_DIR = path.resolve(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(process.cwd(), "data"));

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS candidates (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status TEXT NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  linkedin TEXT NOT NULL DEFAULT '',
  social TEXT NOT NULL DEFAULT '',
  resume_file TEXT NOT NULL DEFAULT '',
  resume_name TEXT NOT NULL DEFAULT '',
  experience TEXT NOT NULL,
  can_join_immediately INTEGER NOT NULL,
  consent_at TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  -- interview progress
  topic_index INTEGER NOT NULL DEFAULT 0,
  replies_in_topic INTEGER NOT NULL DEFAULT 0,
  candidate_messages INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  ended_at TEXT,
  ended_reason TEXT,
  switch_count INTEGER NOT NULL DEFAULT 0,
  paste_attempts INTEGER NOT NULL DEFAULT 0,
  asides_in_topic INTEGER NOT NULL DEFAULT 0,
  asides_in_row INTEGER NOT NULL DEFAULT 0,
  aside_count INTEGER NOT NULL DEFAULT 0,
  page_ids TEXT NOT NULL DEFAULT '[]',
  ai_provider TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  topic TEXT NOT NULL,
  created_at TEXT NOT NULL,
  image TEXT NOT NULL DEFAULT '',
  UNIQUE (candidate_id, seq)
);

CREATE TABLE IF NOT EXISTS switch_events (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  ms INTEGER,
  counted INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS evaluations (
  candidate_id TEXT PRIMARY KEY REFERENCES candidates(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  result TEXT,
  error TEXT,
  provider TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hr_scores (
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  reviewer TEXT NOT NULL,
  reasoning INTEGER NOT NULL,
  ai INTEGER NOT NULL,
  growth INTEGER NOT NULL,
  finance INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, reviewer)
);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS history (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_candidate ON messages(candidate_id, seq);
CREATE INDEX IF NOT EXISTS idx_switch_candidate ON switch_events(candidate_id, at);
`;

/** Additive migrations for databases created before a column existed. */
const ADDED_COLUMNS: [string, string][] = [
  ["asides_in_topic", "INTEGER NOT NULL DEFAULT 0"],
  ["asides_in_row", "INTEGER NOT NULL DEFAULT 0"],
  ["aside_count", "INTEGER NOT NULL DEFAULT 0"],
  ["linkedin", "TEXT NOT NULL DEFAULT ''"],
  ["social", "TEXT NOT NULL DEFAULT ''"],
  ["resume_file", "TEXT NOT NULL DEFAULT ''"],
  ["resume_name", "TEXT NOT NULL DEFAULT ''"],
];

/**
 * Real candidates can never be deleted, by this app or by anyone running SQL on the file.
 * Only test data (emails at example.com) can be removed. Their chats are covered too.
 */
const KEEP_CANDIDATES = `
CREATE TRIGGER IF NOT EXISTS keep_candidates BEFORE DELETE ON candidates
WHEN OLD.email NOT LIKE '%@example.com'
BEGIN SELECT RAISE(ABORT, 'Candidates are never deleted. Move them to Rejected instead.'); END;

CREATE TRIGGER IF NOT EXISTS keep_messages BEFORE DELETE ON messages
WHEN (SELECT email FROM candidates WHERE id = OLD.candidate_id) NOT LIKE '%@example.com'
BEGIN SELECT RAISE(ABORT, 'Chat messages are never deleted.'); END;
`;

function migrate(db: DatabaseSync) {
  const have = new Set((db.prepare("PRAGMA table_info(candidates)").all() as { name: string }[]).map((r) => r.name));
  for (const [name, def] of ADDED_COLUMNS) {
    if (!have.has(name)) db.exec(`ALTER TABLE candidates ADD COLUMN ${name} ${def}`);
  }
  const msgCols = new Set((db.prepare("PRAGMA table_info(messages)").all() as { name: string }[]).map((r) => r.name));
  if (!msgCols.has("image")) db.exec("ALTER TABLE messages ADD COLUMN image TEXT NOT NULL DEFAULT ''");
  // Old stage names become their pipeline stage. History keeps the words used at the time.
  const rename = db.prepare("UPDATE candidates SET status = ? WHERE status = ?");
  for (const [from, to] of Object.entries(LEGACY_STATUS)) rename.run(to, from);
}

// ---------- Automatic backups ----------

export const BACKUP_DIR = path.join(DATA_DIR, "backups");
const BACKUP_EVERY_MS = 6 * 3600_000;
const BACKUPS_KEPT = 28; // one week at four a day

/** Copies the database to DATA_DIR/backups/auto-<time>.db and keeps the newest 28. */
export function backupNow(): string {
  mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const file = path.join(BACKUP_DIR, `auto-${stamp}.db`);
  rmSync(file, { force: true }); // VACUUM INTO refuses to overwrite
  db().prepare("VACUUM INTO ?").run(file);
  const autos = readdirSync(BACKUP_DIR).filter((f) => /^auto-.*\.db$/.test(f)).sort();
  for (const old of autos.slice(0, Math.max(0, autos.length - BACKUPS_KEPT))) rmSync(path.join(BACKUP_DIR, old), { force: true });
  return file;
}

/** The newest automatic backup's time, or null if there is none yet. */
export function lastBackupAt(): Date | null {
  try {
    const autos = readdirSync(BACKUP_DIR).filter((f) => /^auto-.*\.db$/.test(f)).sort();
    const newest = autos.at(-1);
    return newest ? statSync(path.join(BACKUP_DIR, newest)).mtime : null;
  } catch {
    return null;
  }
}

function scheduleBackups(file: string) {
  if (file === ":memory:" || process.env.VITEST || process.env.NODE_ENV === "test") return;
  const run = () => {
    try {
      const last = lastBackupAt();
      if (!last || Date.now() - last.getTime() >= BACKUP_EVERY_MS - 60_000) backupNow();
    } catch (e) {
      console.error("Automatic backup failed:", e);
    }
  };
  setTimeout(run, 5_000).unref();
  setInterval(run, 30 * 60_000).unref();
}

function open(): DatabaseSync {
  mkdirSync(DATA_DIR, { recursive: true });
  const file = process.env.DB_FILE || path.join(DATA_DIR, "grade.db");
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  migrate(db);
  db.exec(KEEP_CANDIDATES);
  scheduleBackups(file);
  return db;
}

/**
 * The connection is kept on globalThis so hot reloads in development reuse it. A reload can bring a new
 * column, though, so the migrations run again whenever this module's schema differs from the one the
 * connection was opened with (they only add what's missing).
 */
const SCHEMA_KEY = SCHEMA + JSON.stringify(ADDED_COLUMNS) + migrate.toString();
const g = globalThis as unknown as { __gradeDb?: DatabaseSync; __gradeDbSchema?: string };
export function db(): DatabaseSync {
  if (!g.__gradeDb) {
    g.__gradeDb = open();
    g.__gradeDbSchema = SCHEMA_KEY;
  } else if (g.__gradeDbSchema !== SCHEMA_KEY) {
    g.__gradeDb.exec(SCHEMA);
    migrate(g.__gradeDb);
    g.__gradeDbSchema = SCHEMA_KEY;
  }
  return g.__gradeDb;
}

/** Tests only: point at a fresh database. */
export function resetDbForTests(file = ":memory:") {
  g.__gradeDb?.close();
  process.env.DB_FILE = file;
  g.__gradeDb = undefined;
}

const now = () => new Date().toISOString();

function makeRef(): string {
  const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  let s = "";
  for (let i = 0; i < 5; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return `GR-${s}`;
}

// ---------- Types ----------

export type EndedReason = "completed" | "tab_switching" | "message_limit" | "left_early";

export type Candidate = {
  id: string;
  ref: string;
  createdAt: string;
  updatedAt: string;
  status: Status;
  fullName: string;
  email: string;
  phone: string;
  linkedin: string;
  /** A brand or client account they manage for work (Instagram, Reddit, YouTube, LinkedIn or Facebook). */
  social: string;
  /** The stored resume's file name inside RESUME_DIR, or "" when none was uploaded. */
  resumeFile: string;
  /** The resume's name as the candidate uploaded it. */
  resumeName: string;
  experience: string;
  canJoinImmediately: boolean;
  topicIndex: number;
  repliesInTopic: number;
  candidateMessages: number;
  startedAt: string | null;
  endedAt: string | null;
  endedReason: EndedReason | null;
  switchCount: number;
  pasteAttempts: number;
  /** Free off-topic messages used in the current topic. */
  asidesInTopic: number;
  /** Off-topic messages in a row, ending with the latest one. */
  asidesInRow: number;
  /** Off-topic messages in the whole chat. */
  asideCount: number;
  aiProvider: string;
};

export type MessageRole = "assistant" | "candidate" | "notice";
/** `image` is a screenshot's file name inside SCREENSHOT_DIR, or "" when the message has none. */
export type Message = { id: string; seq: number; role: MessageRole; text: string; topic: TopicKey; createdAt: string; image: string };

export type EvaluationState = "pending" | "done" | "failed";
export type EvaluationRow<T = unknown> = {
  candidateId: string;
  state: EvaluationState;
  result: T | null;
  error: string | null;
  provider: string;
  updatedAt: string;
};

export type HrScore = Record<CriterionKey, number> & { reviewer: string; updatedAt: string };
export type Note = { id: string; author: string; body: string; createdAt: string };
export type HistoryRow = { id: string; fromStatus: Status | null; toStatus: Status; changedBy: string; reason: string; createdAt: string };

type Row = Record<string, unknown>;

function toCandidate(r: Row): Candidate {
  return {
    id: r.id as string,
    ref: r.ref as string,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
    status: r.status as Status,
    fullName: r.full_name as string,
    email: r.email as string,
    phone: r.phone as string,
    linkedin: (r.linkedin as string) ?? "",
    social: (r.social as string) ?? "",
    resumeFile: (r.resume_file as string) ?? "",
    resumeName: (r.resume_name as string) ?? "",
    experience: r.experience as string,
    canJoinImmediately: Boolean(r.can_join_immediately),
    topicIndex: Number(r.topic_index),
    repliesInTopic: Number(r.replies_in_topic),
    candidateMessages: Number(r.candidate_messages),
    startedAt: (r.started_at as string) ?? null,
    endedAt: (r.ended_at as string) ?? null,
    endedReason: (r.ended_reason as EndedReason) ?? null,
    switchCount: Number(r.switch_count),
    pasteAttempts: Number(r.paste_attempts),
    asidesInTopic: Number(r.asides_in_topic ?? 0),
    asidesInRow: Number(r.asides_in_row ?? 0),
    asideCount: Number(r.aside_count ?? 0),
    aiProvider: r.ai_provider as string,
  };
}

// ---------- Candidates ----------

export class DuplicateEmailError extends Error {}

export function createCandidate(d: Details, meta: { userAgent: string }): Candidate {
  const id = randomUUID();
  const t = now();
  try {
    db()
      .prepare(
        `INSERT INTO candidates (id, ref, created_at, updated_at, status, full_name, email, phone, linkedin, social, experience, can_join_immediately, consent_at, user_agent)
         VALUES (?, ?, ?, ?, 'In progress', ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(id, makeRef(), t, t, d.fullName, d.email, d.phone, d.linkedin, d.social, d.experience, t, meta.userAgent.slice(0, 300));
  } catch (e) {
    if (String(e).includes("UNIQUE") && String(e).includes("email")) throw new DuplicateEmailError();
    throw e;
  }
  return getCandidate(id)!;
}

/** Where uploaded resumes live: next to the database, so they share its disk (the Railway volume in production). */
export const RESUME_DIR = path.join(DATA_DIR, "resumes");

/** Saves a resume for a candidate. `file` is the name inside RESUME_DIR; `name` is what the candidate called it. */
export function saveResume(id: string, bytes: Uint8Array, ext: string, name: string) {
  mkdirSync(RESUME_DIR, { recursive: true });
  const file = `${id}.${ext}`;
  writeFileSync(path.join(RESUME_DIR, file), bytes);
  db().prepare("UPDATE candidates SET resume_file = ?, resume_name = ? WHERE id = ?").run(file, name.slice(0, 200), id);
}

export function getCandidate(id: string): Candidate | null {
  const r = db().prepare("SELECT * FROM candidates WHERE id = ?").get(id) as Row | undefined;
  return r ? toCandidate(r) : null;
}

export function listCandidates(): Candidate[] {
  return (db().prepare("SELECT * FROM candidates ORDER BY created_at DESC").all() as Row[]).map(toCandidate);
}

type ProgressPatch = Partial<
  Pick<Candidate, "topicIndex" | "repliesInTopic" | "candidateMessages" | "startedAt" | "endedAt" | "endedReason" | "switchCount" | "pasteAttempts" | "asidesInTopic" | "asidesInRow" | "asideCount" | "aiProvider">
>;

const COLUMN: Record<keyof ProgressPatch, string> = {
  topicIndex: "topic_index",
  repliesInTopic: "replies_in_topic",
  candidateMessages: "candidate_messages",
  startedAt: "started_at",
  endedAt: "ended_at",
  endedReason: "ended_reason",
  switchCount: "switch_count",
  pasteAttempts: "paste_attempts",
  asidesInTopic: "asides_in_topic",
  asidesInRow: "asides_in_row",
  asideCount: "aside_count",
  aiProvider: "ai_provider",
};

export function updateProgress(id: string, patch: ProgressPatch) {
  const keys = Object.keys(patch) as (keyof ProgressPatch)[];
  if (!keys.length) return;
  const sets = keys.map((k) => `${COLUMN[k]} = ?`).join(", ");
  const values = keys.map((k) => patch[k] ?? null) as (string | number | null)[];
  db().prepare(`UPDATE candidates SET ${sets}, updated_at = ? WHERE id = ?`).run(...values, now(), id);
}

/** Records the page instance a candidate opened. Returns whether it is new, and whether it's their first. */
export function registerPage(id: string, pageId: string): { isNew: boolean; isFirst: boolean } {
  const r = db().prepare("SELECT page_ids FROM candidates WHERE id = ?").get(id) as { page_ids: string } | undefined;
  if (!r) return { isNew: false, isFirst: false };
  const seen = JSON.parse(r.page_ids) as string[];
  if (seen.includes(pageId)) return { isNew: false, isFirst: false };
  db()
    .prepare("UPDATE candidates SET page_ids = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify([...seen, pageId].slice(-50)), now(), id);
  return { isNew: true, isFirst: seen.length === 0 };
}

// ---------- Messages ----------

export function getMessages(candidateId: string): Message[] {
  return (db().prepare("SELECT * FROM messages WHERE candidate_id = ? ORDER BY seq").all(candidateId) as Row[]).map((r) => ({
    id: r.id as string,
    seq: Number(r.seq),
    role: r.role as MessageRole,
    text: r.text as string,
    topic: r.topic as TopicKey,
    createdAt: r.created_at as string,
    image: (r.image as string) ?? "",
  }));
}

export function addMessage(candidateId: string, role: MessageRole, text: string, topic: TopicKey, image = ""): Message {
  const id = randomUUID();
  const t = now();
  const next = db().prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM messages WHERE candidate_id = ?").get(candidateId) as { n: number };
  db()
    .prepare("INSERT INTO messages (id, candidate_id, seq, role, text, topic, created_at, image) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, candidateId, next.n, role, text, topic, t, image);
  return { id, seq: Number(next.n), role, text, topic, createdAt: t, image };
}

/** Where chat screenshots live: next to the database, like resumes. */
export const SCREENSHOT_DIR = path.join(DATA_DIR, "screenshots");

/** Saves a screenshot the candidate shared in the chat and returns its file name inside SCREENSHOT_DIR. */
export function saveScreenshot(candidateId: string, bytes: Uint8Array, ext: string): string {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const file = `${candidateId}-${randomUUID()}.${ext}`;
  writeFileSync(path.join(SCREENSHOT_DIR, file), bytes);
  return file;
}

// ---------- Tab switches ----------

export function addSwitchEvent(candidateId: string, e: SwitchEvent) {
  db()
    .prepare("INSERT INTO switch_events (id, candidate_id, at, kind, ms, counted) VALUES (?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), candidateId, e.at, e.kind, e.ms, e.counted ? 1 : 0);
}

export function getSwitchEvents(candidateId: string): SwitchEvent[] {
  return (db().prepare("SELECT * FROM switch_events WHERE candidate_id = ? ORDER BY at").all(candidateId) as Row[]).map((r) => ({
    at: r.at as string,
    kind: r.kind as SwitchEvent["kind"],
    ms: r.ms === null ? null : Number(r.ms),
    counted: Boolean(r.counted),
  }));
}

// ---------- Evaluations ----------

export function saveEvaluation(candidateId: string, state: EvaluationState, data: { result?: unknown; error?: string; provider?: string } = {}) {
  db()
    .prepare(
      `INSERT INTO evaluations (candidate_id, state, result, error, provider, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(candidate_id) DO UPDATE SET state = excluded.state, result = excluded.result, error = excluded.error, provider = excluded.provider, updated_at = excluded.updated_at`,
    )
    .run(candidateId, state, data.result === undefined ? null : JSON.stringify(data.result), data.error ?? null, data.provider ?? "", now());
}

export function getEvaluation<T>(candidateId: string): EvaluationRow<T> | null {
  const r = db().prepare("SELECT * FROM evaluations WHERE candidate_id = ?").get(candidateId) as Row | undefined;
  if (!r) return null;
  return {
    candidateId,
    state: r.state as EvaluationState,
    result: r.result ? (JSON.parse(r.result as string) as T) : null,
    error: (r.error as string) ?? null,
    provider: r.provider as string,
    updatedAt: r.updated_at as string,
  };
}

export function listEvaluations<T>(): Map<string, EvaluationRow<T>> {
  const rows = db().prepare("SELECT candidate_id FROM evaluations").all() as { candidate_id: string }[];
  return new Map(rows.map((r) => [r.candidate_id, getEvaluation<T>(r.candidate_id)!]));
}

// ---------- HR: scores, notes, stages ----------

export function saveHrScore(candidateId: string, reviewer: string, s: Record<CriterionKey, number>) {
  db()
    .prepare(
      `INSERT INTO hr_scores (candidate_id, reviewer, reasoning, ai, growth, finance, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(candidate_id, reviewer) DO UPDATE SET reasoning = excluded.reasoning, ai = excluded.ai, growth = excluded.growth, finance = excluded.finance, updated_at = excluded.updated_at`,
    )
    .run(candidateId, reviewer, s.reasoning, s.ai, s.growth, s.finance, now());
}

export function getHrScores(candidateId: string): HrScore[] {
  return (db().prepare("SELECT * FROM hr_scores WHERE candidate_id = ? ORDER BY updated_at").all(candidateId) as Row[]).map((r) => ({
    reviewer: r.reviewer as string,
    reasoning: Number(r.reasoning),
    ai: Number(r.ai),
    growth: Number(r.growth),
    finance: Number(r.finance),
    updatedAt: r.updated_at as string,
  }));
}

export function listHrScores(): Map<string, HrScore[]> {
  const out = new Map<string, HrScore[]>();
  for (const r of db().prepare("SELECT * FROM hr_scores").all() as Row[]) {
    const list = out.get(r.candidate_id as string) ?? [];
    list.push({
      reviewer: r.reviewer as string,
      reasoning: Number(r.reasoning),
      ai: Number(r.ai),
      growth: Number(r.growth),
      finance: Number(r.finance),
      updatedAt: r.updated_at as string,
    });
    out.set(r.candidate_id as string, list);
  }
  return out;
}

export function addNote(candidateId: string, author: string, body: string) {
  db().prepare("INSERT INTO notes (id, candidate_id, author, body, created_at) VALUES (?, ?, ?, ?, ?)").run(randomUUID(), candidateId, author, body, now());
}

export function getNotes(candidateId: string): Note[] {
  return (db().prepare("SELECT * FROM notes WHERE candidate_id = ? ORDER BY created_at DESC").all(candidateId) as Row[]).map((r) => ({
    id: r.id as string,
    author: r.author as string,
    body: r.body as string,
    createdAt: r.created_at as string,
  }));
}

export function setStatus(candidateId: string, to: Status, changedBy: string, reason = "") {
  const c = getCandidate(candidateId);
  if (!c || c.status === to) return;
  db().prepare("UPDATE candidates SET status = ?, updated_at = ? WHERE id = ?").run(to, now(), candidateId);
  db()
    .prepare("INSERT INTO history (id, candidate_id, from_status, to_status, changed_by, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), candidateId, c.status, to, changedBy, reason, now());
}

/** Every stage change for every candidate, oldest first. For the pipeline and funnel. */
export function listAllHistory(): (HistoryRow & { candidateId: string })[] {
  return (db().prepare("SELECT * FROM history ORDER BY created_at ASC").all() as Row[]).map((r) => ({
    id: r.id as string,
    candidateId: r.candidate_id as string,
    fromStatus: (r.from_status as Status) ?? null,
    toStatus: r.to_status as Status,
    changedBy: r.changed_by as string,
    reason: r.reason as string,
    createdAt: r.created_at as string,
  }));
}

export function getHistory(candidateId: string): HistoryRow[] {
  return (db().prepare("SELECT * FROM history WHERE candidate_id = ? ORDER BY created_at DESC").all(candidateId) as Row[]).map((r) => ({
    id: r.id as string,
    fromStatus: (r.from_status as Status) ?? null,
    toStatus: r.to_status as Status,
    changedBy: r.changed_by as string,
    reason: r.reason as string,
    createdAt: r.created_at as string,
  }));
}
