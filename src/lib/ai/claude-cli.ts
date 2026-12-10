import "server-only";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";
import { AiError, MODEL, type AiClient, type ChatTurn, type JsonArgs, type StreamArgs } from "./types";

/**
 * Local development only: runs the Claude Code CLI already signed in on this computer.
 * Use the Claude API (ANTHROPIC_API_KEY) for real candidates.
 *
 * Each call is stateless: the whole conversation goes in the prompt.
 */

function findCli(): string {
  if (process.env.CLAUDE_CLI_PATH) return process.env.CLAUDE_CLI_PATH;
  const exe = process.platform === "win32" ? "claude.exe" : "claude";
  const extDir = path.join(os.homedir(), ".vscode", "extensions");
  if (existsSync(extDir)) {
    const found = readdirSync(extDir)
      .filter((d) => d.startsWith("anthropic.claude-code-"))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((d) => path.join(extDir, d, "resources", "native-binary", exe))
      .find((p) => existsSync(p));
    if (found) return found;
  }
  return exe; // on PATH
}

/** The CLI takes the system prompt from a file; write each distinct prompt once. */
function systemPromptFile(system: string): string {
  const dir = path.join(os.tmpdir(), "grade-screening-prompts");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${createHash("sha256").update(system).digest("hex").slice(0, 16)}.txt`);
  if (!existsSync(file)) writeFileSync(file, system, "utf8");
  return file;
}

function baseArgs(system: string, effort: string): string[] {
  return [
    "-p",
    "--model", MODEL,
    "--system-prompt-file", systemPromptFile(system),
    "--tools", "",
    "--setting-sources", "",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--effort", effort,
  ];
}

/** Candidate text is data: keep it from closing our tags. */
const escape = (s: string) => s.replace(/<\/?(message|conversation|system_note)\b/gi, (m) => m.replace("<", "‹"));

function renderConversation(turns: ChatTurn[], note: string): string {
  const body = turns
    .map((t) => `<message from="${t.role === "user" ? "candidate" : "you"}">\n${escape(t.text)}\n</message>`)
    .join("\n");
  return [
    "<conversation>",
    body,
    "</conversation>",
    "",
    "<system_note>",
    note,
    "</system_note>",
    "",
    "Write your next message to the candidate. Your output is sent to them exactly as written: the message text only, with no notes, plans or commentary.",
  ].join("\n");
}

function run(args: string[], stdin: string, signal?: AbortSignal) {
  const child = spawn(findCli(), args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const onAbort = () => child.kill();
  signal?.addEventListener("abort", onAbort, { once: true });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  child.stdin.end(stdin);
  const done = new Promise<number>((resolve, reject) => {
    child.on("error", (e) => reject(new AiError(`Couldn't start the Claude CLI: ${e.message}`, "unavailable")));
    child.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      resolve(code ?? 0);
    });
  });
  return { child, done, stderr: () => stderr };
}

export function claudeCliClient(): AiClient {
  return {
    name: "claude-cli",

    async *streamText({ system, turns, note, effort }: StreamArgs, signal?: AbortSignal) {
      const args = [...baseArgs(system, effort), "--output-format", "stream-json", "--include-partial-messages", "--verbose"];
      const { child, done, stderr } = run(args, renderConversation(turns, note), signal);
      let failed: string | null = null;
      for await (const line of createInterface({ input: child.stdout })) {
        if (!line.trim()) continue;
        let ev: { type?: string; is_error?: boolean; result?: string; event?: { type?: string; delta?: { type?: string; text?: string } } };
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        if (ev.type === "stream_event" && ev.event?.type === "content_block_delta" && ev.event.delta?.type === "text_delta") {
          yield ev.event.delta.text ?? "";
        } else if (ev.type === "result" && ev.is_error) {
          failed = String(ev.result ?? "Unknown error");
        }
      }
      const code = await done;
      if (failed || code !== 0) throw new AiError(`Claude CLI failed: ${failed ?? stderr().slice(0, 300)}`, "unavailable");
    },

    async json<T>({ system, prompt, schema, effort }: JsonArgs<T>): Promise<T> {
      // The CLI's validator rejects the draft-2020-12 "$schema" header zod adds; the schema itself is fine without it.
      const { $schema: _drop, ...plain } = z.toJSONSchema(schema) as Record<string, unknown>;
      void _drop;
      const jsonSchema = JSON.stringify(plain);
      const args = [...baseArgs(system, effort), "--output-format", "json", "--json-schema", jsonSchema];
      const { child, done, stderr } = run(args, prompt);
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      const code = await done;
      let parsed: { is_error?: boolean; result?: string; structured_output?: unknown };
      try {
        parsed = JSON.parse(out);
      } catch {
        throw new AiError(`Claude CLI returned unreadable output (exit ${code}): ${stderr().slice(0, 300)}`, "bad_output");
      }
      if (parsed.is_error) throw new AiError(`Claude CLI failed: ${parsed.result}`, "unavailable");
      const result = schema.safeParse(parsed.structured_output);
      if (!result.success) throw new AiError("Claude CLI output didn't match the schema.", "bad_output");
      return result.data;
    },
  };
}
