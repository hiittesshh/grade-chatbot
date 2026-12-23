import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import type { Scorecard } from "./scorecard";
import { DATA_DIR } from "../db";

/** Scores live in their own SQLite file so they never touch the chat database. History is kept; the latest version wins. */

export type ScoreStatus = "pending" | "done" | "failed";
export type ScoreRecord = {
  sessionId: string;
  version: number;
  createdAt: string;
  provider: string;
  status: ScoreStatus;
  error: string | null;
  scorecard: Scorecard | null;
};

/** A pending row older than this is treated as dead (server restarted mid-score) and no longer blocks a new score. */
export const PENDING_STALE_MS = 10 * 60 * 1000;

let db: DatabaseSync | null = null;
let dbPath = "";

function open(): DatabaseSync {
  const file = path.join(DATA_DIR, "stage4-scores.db");
  if (db && dbPath === file) return db;
  db?.close();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  dbPath = file;
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS s4_scores (
      session_id TEXT NOT NULL, version INTEGER NOT NULL, created_at TEXT NOT NULL, provider TEXT NOT NULL,
      scorecard_json TEXT, status TEXT NOT NULL CHECK (status IN ('pending','done','failed')), error TEXT,
      PRIMARY KEY (session_id, version)
    );
  `);
  return db;
}

type Row = { session_id: string; version: number; created_at: string; provider: string; scorecard_json: string | null; status: ScoreStatus; error: string | null };
const toRecord = (r: Row): ScoreRecord => {
  let scorecard: Scorecard | null = null;
  try {
    scorecard = r.scorecard_json ? (JSON.parse(r.scorecard_json) as Scorecard) : null;
  } catch {
    scorecard = null;
  }
  return { sessionId: r.session_id, version: r.version, createdAt: r.created_at, provider: r.provider, status: r.status, error: r.error, scorecard };
};

export function latestScore(sessionId: string): ScoreRecord | null {
  const r = open().prepare("SELECT * FROM s4_scores WHERE session_id = ? ORDER BY version DESC LIMIT 1").get(sessionId) as Row | undefined;
  return r ? toRecord(r) : null;
}

/** The newest finished scorecard, even when a newer attempt is pending or failed. */
export function latestDoneScore(sessionId: string): ScoreRecord | null {
  const r = open().prepare("SELECT * FROM s4_scores WHERE session_id = ? AND status = 'done' ORDER BY version DESC LIMIT 1").get(sessionId) as Row | undefined;
  return r ? toRecord(r) : null;
}

export function listScores(sessionId: string): ScoreRecord[] {
  return (open().prepare("SELECT * FROM s4_scores WHERE session_id = ? ORDER BY version DESC").all(sessionId) as Row[]).map(toRecord);
}

/** Newest finished score per session, for the list page. */
export function latestDoneBySession(): Map<string, ScoreRecord> {
  const rows = open()
    .prepare(
      `SELECT s.* FROM s4_scores s
       WHERE s.status = 'done' AND s.version = (SELECT MAX(version) FROM s4_scores x WHERE x.session_id = s.session_id AND x.status = 'done')`,
    )
    .all() as Row[];
  return new Map(rows.map((r) => [r.session_id, toRecord(r)]));
}

/** Records a pending score, unless a live one already exists. Returns null in that case. Synchronous, so two callers cannot both win. */
export function beginScore(sessionId: string, provider: string): ScoreRecord | null {
  const d = open();
  d.exec("BEGIN IMMEDIATE");
  try {
    const last = d.prepare("SELECT * FROM s4_scores WHERE session_id = ? ORDER BY version DESC LIMIT 1").get(sessionId) as Row | undefined;
    if (last?.status === "pending" && Date.now() - Date.parse(last.created_at) < PENDING_STALE_MS) {
      d.exec("ROLLBACK");
      return null;
    }
    const version = (last?.version ?? 0) + 1;
    const createdAt = new Date().toISOString();
    d.prepare("INSERT INTO s4_scores (session_id, version, created_at, provider, scorecard_json, status, error) VALUES (?,?,?,?,NULL,'pending',NULL)").run(sessionId, version, createdAt, provider);
    d.exec("COMMIT");
    return { sessionId, version, createdAt, provider, status: "pending", error: null, scorecard: null };
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}

export function finishScore(sessionId: string, version: number, scorecard: Scorecard): void {
  open().prepare("UPDATE s4_scores SET status = 'done', scorecard_json = ?, error = NULL WHERE session_id = ? AND version = ?").run(JSON.stringify(scorecard), sessionId, version);
}

export function failScore(sessionId: string, version: number, error: string): void {
  open().prepare("UPDATE s4_scores SET status = 'failed', error = ? WHERE session_id = ? AND version = ?").run(error.slice(0, 500), sessionId, version);
}

/** Test helper: close the handle so the DB file can be removed. */
export function closeScoreStore(): void {
  db?.close();
  db = null;
  dbPath = "";
}
