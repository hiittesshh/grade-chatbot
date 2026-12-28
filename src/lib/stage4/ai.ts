import Anthropic from "@anthropic-ai/sdk";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { REFUSAL_BUBBLE } from "./prompt";
import { DEFAULT_SPEAKER, normalizeSpeaker, SPEAKER_IDS } from "./speakers";

export type ChatImage = { mime: "image/png" | "image/jpeg" | "image/webp"; data: string /* base64 */ };
export type ChatTurn = { role: "bot" | "candidate"; text: string; speaker?: string; image?: ChatImage };
export type BotBubble = { text: string; speaker: string };

export type AiRequest = {
  system: string;
  /** Prior transcript. Empty on the opening turn. */
  history: ChatTurn[];
  /** Per-turn state note (server-owned). */
  stateNote: string;
  /** Extra note appended after the state note, e.g. the length-retry note. */
  extraNote?: string;
  /** Candidate first name, for the fake provider. */
  firstName?: string;
};

export type AiReply = { bubbles: BotBubble[]; advance: boolean; end: boolean; /** This reply only explains something the candidate did not understand. */ clarify?: boolean };

/** Thrown when the model cannot be reached or returns nothing usable. The caller must not advance state. */
export class S4AiError extends Error {
  constructor(message: string, readonly retryable = true) {
    super(message);
    this.name = "S4AiError";
  }
}

const replySchema = z.object({
  bubbles: z
    .array(z.object({ text: z.string(), speaker: z.string().optional() }))
    .min(1)
    .transform((bs) => bs.map((b) => ({ text: b.text, speaker: normalizeSpeaker(b.speaker) }))),
  advance: z.boolean().default(false),
  end: z.boolean().default(false),
  clarify: z.boolean().default(false),
});

const JSON_SCHEMA = {
  type: "object",
  properties: {
    bubbles: {
      type: "array",
      items: {
        type: "object",
        properties: { text: { type: "string" }, speaker: { type: "string", enum: SPEAKER_IDS } },
        required: ["text", "speaker"],
        additionalProperties: false,
      },
    },
    advance: { type: "boolean" },
    end: { type: "boolean" },
    clarify: { type: "boolean" },
  },
  required: ["bubbles", "advance", "end", "clarify"],
  additionalProperties: false,
};

export type Provider = "anthropic" | "claude-cli" | "fake";

export function resolveProvider(): Provider {
  const p = process.env.S4_AI_PROVIDER;
  if (p === "anthropic" || p === "claude-cli" || p === "fake") return p;
  return process.env.ANTHROPIC_API_KEY ? "anthropic" : "claude-cli";
}

export async function generateReply(req: AiRequest): Promise<AiReply> {
  switch (resolveProvider()) {
    case "anthropic":
      return anthropicReply(req);
    case "claude-cli":
      return cliReply(req);
    default:
      return fakeReply(req);
  }
}

/** Defensive parse: the first {...} block in the text. */
export function parseReply(raw: string): AiReply {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new S4AiError("no JSON in model output");
  let obj: unknown;
  try {
    obj = JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw new S4AiError("bad JSON in model output");
  }
  const r = replySchema.safeParse(obj);
  if (!r.success) throw new S4AiError("model output did not match the schema");
  return r.data;
}

// ---------------------------------------------------------------- anthropic

let client: Anthropic | null = null;
/** Set once the API rejects structured outputs combined with the web_search server tool. */
let combinedUnsupported = false;

const WEB_SEARCH = { type: "web_search_20260318", name: "web_search", max_uses: 3 } as const;

function turnContent(t: ChatTurn): string | Anthropic.Beta.BetaContentBlockParam[] {
  if (t.role !== "candidate" || !t.image) return t.text;
  return [
    { type: "image", source: { type: "base64", media_type: t.image.mime, data: t.image.data } },
    { type: "text", text: t.text || "(The candidate sent this image with no caption.)" },
  ];
}

function toMessages(req: AiRequest): Anthropic.Beta.BetaMessageParam[] {
  const out: Anthropic.Beta.BetaMessageParam[] = [];
  const merge = (role: "user" | "assistant", content: string | Anthropic.Beta.BetaContentBlockParam[]) => {
    const last = out[out.length - 1];
    if (last && last.role === role && typeof last.content === "string" && typeof content === "string") {
      last.content += `\n${content}`; // two bot bubbles of one turn: the API wants strict alternation
    } else out.push({ role, content });
  };
  for (const t of req.history) {
    const text = t.role === "bot" && t.speaker && t.speaker !== DEFAULT_SPEAKER ? `[${t.speaker}] ${t.text}` : t.text;
    merge(t.role === "bot" ? "assistant" : "user", turnContent({ ...t, text }));
  }
  if (out.length === 0 || out[out.length - 1].role !== "user") {
    out.push({ role: "user", content: "(The chat has just been opened. Send your opening message.)" });
  }
  out.push({ role: "system", content: [req.stateNote, req.extraNote].filter(Boolean).join("\n") });
  return out;
}

function mapError(e: unknown): never {
  if (e instanceof Anthropic.RateLimitError) throw new S4AiError("rate limited");
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
    throw new S4AiError("anthropic credentials rejected", false);
  }
  if (e instanceof Anthropic.APIConnectionError) throw new S4AiError("connection problem");
  if (e instanceof Anthropic.APIError) throw new S4AiError(`anthropic api error ${e.status ?? ""}`);
  throw e;
}

type CallOpts = {
  messages: Anthropic.Beta.BetaMessageParam[];
  system: string;
  tools: boolean;
  format: boolean;
  /** Overrides the reply schema (structured scoring). */
  schema?: object;
  effort?: "low" | "medium";
};

/** One logical call: continues on pause_turn (server tools can pause long turns). Returns final text or a refusal marker. */
async function call(o: CallOpts): Promise<{ text: string } | { refusal: true }> {
  client ??= new Anthropic();
  const messages = [...o.messages];
  for (let i = 0; i < 5; i++) {
    let res: Anthropic.Beta.BetaMessage;
    try {
      res = await client.beta.messages.create({
        model: "claude-opus-5-5",
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: [{ type: "text", text: o.system, cache_control: { type: "ephemeral" } }],
        messages,
        ...(o.tools ? { tools: [WEB_SEARCH] } : {}),
        output_config: { effort: o.effort ?? "low", ...(o.format ? { format: { type: "json_schema" as const, schema: (o.schema ?? JSON_SCHEMA) as Record<string, unknown> } } : {}) },
      });
    } catch (e) {
      if (e instanceof Anthropic.BadRequestError) throw e; // lets the caller try the two-step path
      return mapError(e);
    }
    if (res.stop_reason === "refusal") return { refusal: true };
    if (res.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
      continue;
    }
    if (res.stop_reason === "max_tokens") throw new S4AiError("model output was cut off");
    return { text: res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("") };
  }
  throw new S4AiError("model kept pausing");
}

async function anthropicReply(req: AiRequest): Promise<AiReply> {
  const messages = toMessages(req);
  const refusal: AiReply = { bubbles: [{ text: REFUSAL_BUBBLE, speaker: DEFAULT_SPEAKER }], advance: false, end: false };
  if (!combinedUnsupported) {
    try {
      const r = await call({ messages, system: req.system, tools: true, format: true });
      return "refusal" in r ? refusal : parseReply(r.text);
    } catch (e) {
      if (!(e instanceof Anthropic.BadRequestError)) throw e;
      combinedUnsupported = true; // structured outputs + server tools rejected: use the two-step path from now on
    }
  }
  // Step 1: tools, free text (the model may search, then drafts its reply as JSON text).
  // Step 2: no tools, structured output formats that draft.
  try {
    const draft = await call({ messages, system: req.system, tools: true, format: false });
    if ("refusal" in draft) return refusal;
    const fmt = await call({
      system: req.system,
      tools: false,
      format: true,
      messages: [...messages, { role: "assistant", content: draft.text || "{}" }, { role: "user", content: "Return that reply as the JSON object, nothing else." }],
    });
    return "refusal" in fmt ? refusal : parseReply(fmt.text);
  } catch (e) {
    if (e instanceof Anthropic.BadRequestError) return mapError(e);
    throw e;
  }
}

// ---------------------------------------------------------------- claude CLI (local dev)

/** Writes a shared image to a temp file the CLI can open with its Read tool; same image, same file. */
export function cliImagePath(img: ChatImage): string {
  const dir = path.join(os.tmpdir(), "s4-cli-images");
  const ext = img.mime === "image/png" ? "png" : img.mime === "image/webp" ? "webp" : "jpg";
  const file = path.join(dir, `${createHash("sha1").update(img.data).digest("hex").slice(0, 20)}.${ext}`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, Buffer.from(img.data, "base64"));
  }
  return file;
}

function cliPrompt(req: AiRequest): string {
  // The CLI cannot take image blocks, so each shared image is saved to a temp file and the model opens it with Read.
  const transcript = req.history
    .map((t) => {
      const who = t.role === "bot" ? (t.speaker && t.speaker !== DEFAULT_SPEAKER ? t.speaker.toUpperCase() : "YOU") : "CANDIDATE";
      const img = t.image ? ` [the candidate attached an image of their post. Look at it with the Read tool before replying: ${cliImagePath(t.image)}]` : "";
      return `${who}: ${t.text}${img}`;
    })
    .join("\n");
  return [
    "<instructions>",
    req.system,
    "</instructions>",
    "",
    "<transcript>",
    transcript || "(empty, the chat has just been opened)",
    "</transcript>",
    "",
    "<state>",
    req.stateNote,
    req.extraNote ?? "",
    "</state>",
    "",
    'Write YOUR next message now. Reply with ONLY one JSON object {"bubbles": [{"text": string, "speaker": string}], "advance": boolean, "end": boolean, "clarify": boolean}. No other text.',
  ].join("\n");
}

function cliReply(req: AiRequest): Promise<AiReply> {
  return new Promise((resolve, reject) => {
    // S4_CLAUDE_BIN: full path to a claude binary (e.g. the one bundled with the VS Code extension).
    // With a full path no shell is needed; the bare "claude" command needs the shell on Windows.
    const bin = process.env.S4_CLAUDE_BIN?.trim();
    const shell = !bin && process.platform === "win32";
    const sys =
      "Use the Read tool to look at any image file named in the transcript, and WebSearch only to look up an AI tool you do not know. Then output only the JSON object requested.";
    const args = ["-p", "--output-format", "json", "--allowedTools", "Read,WebSearch", "--system-prompt", shell ? `"${sys}"` : sys];
    let child;
    try {
      // A neutral working folder keeps the CLI from loading this repo's own agent instructions.
      child = spawn(bin || "claude", args, { shell, windowsHide: true, cwd: os.tmpdir() });
    } catch {
      reject(new S4AiError("claude CLI not available", false));
      return;
    }
    let out = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new S4AiError("claude CLI timed out"));
    }, 90_000);
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.on("error", () => {
      clearTimeout(timer);
      reject(new S4AiError("claude CLI not available", false));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new S4AiError(`claude CLI exited with ${code}`));
      try {
        let text = out;
        try {
          const env = JSON.parse(out) as { result?: unknown };
          if (typeof env.result === "string") text = env.result;
        } catch {
          /* plain text output: parse as is */
        }
        resolve(parseReply(text));
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(cliPrompt(req));
  });
}

// ---------------------------------------------------------------- fake (tests, offline demos)

/**
 * Deterministic. Test switches inside the candidate's last message:
 * [[long]] over-long reply (fixed on retry), [[stubborn]] over-long even on retry, [[md]] markdown reply,
 * [[advance]] sets advance, [[end]] sets end, [[confused]] sets clarify, [[fail]] throws.
 */
export function fakeReply(req: AiRequest): AiReply {
  const r = fakeRaw(req);
  const hint = /BUBBLE SPEAKERS: (.+)/.exec(req.stateNote)?.[1]?.split(",").map((x) => x.trim()) ?? [DEFAULT_SPEAKER];
  const lost = [...req.history].reverse().find((t) => t.role === "candidate")?.text.includes("[[confused]]") ?? false;
  return { ...r, clarify: lost, bubbles: r.bubbles.map((text, i) => ({ text, speaker: hint[Math.min(i, hint.length - 1)] })) };
}

function fakeRaw(req: AiRequest): { bubbles: string[]; advance: boolean; end: boolean } {
  const last = [...req.history].reverse().find((t) => t.role === "candidate")?.text ?? "";
  const retry = (req.extraNote ?? "").startsWith("Too long");
  const name = req.firstName ?? "there";
  const note = req.stateNote;
  if (last.includes("[[fail]]")) throw new S4AiError("fake failure");
  if (note.includes("MODE: open")) {
    return { bubbles: [`Hey ${name}! I'm from the hiring team at Grade.`, "What are you up to these days work-wise?"], advance: false, end: false };
  }
  const advance = last.includes("[[advance]]") || note.includes("MODE: advance") || note.includes("MODE: after_image");
  const end = last.includes("[[end]]") || note.includes("MODE: final") && /so far: (\d+), max (\d+)/.test(note) && (() => { const m = /so far: (\d+), max (\d+)/.exec(note)!; return +m[1] >= +m[2]; })();
  const longText =
    "That is really interesting and I would love to understand more about how you think about it because it matters a lot to us and to the team here. " +
    "Honestly there is so much to unpack in what you just told me, and I could go on about it for a while if I am being fully honest. " +
    "So tell me more about it, what part of it do you enjoy the most when you sit down to do it?";
  if (last.includes("[[stubborn]]") || (last.includes("[[long]]") && !retry)) return { bubbles: [longText], advance, end };
  if (last.includes("[[md]]")) return { bubbles: ["**Nice** one!\n- first\n- second", "What happened next?"], advance, end };
  if (end) return { bubbles: ["Thanks so much for chatting, " + name + "!", "The Grade team will read this and reply by email."], advance: false, end: true };
  if (note.includes("MODE: wait_image")) return { bubbles: ["No rush, take your time!", "Upload it with the attach button whenever it's ready."], advance: false, end: false };
  if (note.includes("MODE: image_arrived")) return { bubbles: ["Ooh, nice colours on that one.", "How did you make the main visual?"], advance: false, end: false };
  const two = (BUBBLE_SPEAKERS(note) ?? 1) > 1;
  return {
    bubbles: two ? ["Got it, that helps!", "Let's switch gears a bit, shall we?"] : [advance ? "Got it, that helps!" : "Ha, interesting.", "What made you go for that?"],
    advance,
    end: false,
  };
}

function BUBBLE_SPEAKERS(note: string): number | null {
  const m = /BUBBLE SPEAKERS: (.+)/.exec(note);
  return m ? m[1].split(",").length : null;
}

// ---------------------------------------------------------------- raw HTML (post studio)

export type HtmlRequest = { system: string; prompt: string };

/** Plain-text generation for the post studio: no tools, no JSON. The caller extracts and sanitises the HTML. */
export async function generateHtml(req: HtmlRequest): Promise<string> {
  switch (resolveProvider()) {
    case "anthropic": {
      const r = await call({ system: req.system, tools: false, format: false, messages: [{ role: "user", content: req.prompt }] });
      if ("refusal" in r) throw new S4AiError("the model declined to design that", false);
      return r.text;
    }
    case "claude-cli":
      return cliText(req);
    default:
      return fakeHtml(req);
  }
}

function cliText(req: HtmlRequest): Promise<string> {
  return new Promise((resolve, reject) => {
    const bin = process.env.S4_CLAUDE_BIN?.trim();
    const shell = !bin && process.platform === "win32";
    const sys = `${req.system}\nYou have no tools. Output only the requested HTML document.`.replace(/\s+/g, " ");
    const args = ["-p", "--output-format", "json", "--system-prompt", shell ? `"${sys.replace(/"/g, "'")}"` : sys];
    let child;
    try {
      child = spawn(bin || "claude", args, { shell, windowsHide: true, cwd: os.tmpdir() });
    } catch {
      reject(new S4AiError("claude CLI not available", false));
      return;
    }
    let out = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new S4AiError("claude CLI timed out"));
    }, 120_000);
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.on("error", () => {
      clearTimeout(timer);
      reject(new S4AiError("claude CLI not available", false));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new S4AiError(`claude CLI exited with ${code}`));
      let text = out;
      try {
        const env = JSON.parse(out) as { result?: unknown };
        if (typeof env.result === "string") text = env.result;
      } catch {
        /* plain text output */
      }
      resolve(text);
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(req.prompt);
  });
}

/** Deterministic design for tests and offline demos. Echoes the request's size and watermark. */
function fakeHtml(req: HtmlRequest): string {
  const size = /SIZE: 1080x1350/.test(req.prompt) ? "1080x1350" : "1080x1080";
  const [w, h] = size.split("x");
  const mark = /WATERMARK: (.+)/.exec(req.prompt)?.[1]?.trim() ?? "";
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0}body{width:${w}px;height:${h}px;background:#0b3d2e;color:#fff;font-family:Arial,sans-serif;display:flex;align-items:center;justify-content:center;position:relative}
h1{font-size:160px;margin:0}.wm{position:absolute;right:40px;bottom:32px;font-size:28px;opacity:.7}
</style></head><body><h1>Fake post</h1><div class="wm">${esc(mark)}</div></body></html>`;
}

// ---------------------------------------------------------------- generic structured JSON (scoring)

export type JsonRequest<T> = {
  system: string;
  prompt: string;
  /** JSON schema for structured output (anthropic). */
  schema: object;
  /** Images the model must look at (anthropic: image blocks; claude-cli: temp files read with Read). */
  images?: ChatImage[];
  /** Validates the parsed object and returns it typed. Throw to trigger the single retry. */
  parse: (raw: unknown) => T;
  /** What the fake provider returns. */
  fake: () => unknown;
  timeoutMs?: number;
};

/** First balanced {...} that parses, tolerant of prose and code fences around it. */
export function extractJson(text: string): unknown {
  const t = text.trim();
  try {
    const v = JSON.parse(t);
    if (v && typeof v === "object") return v;
  } catch {
    /* fall through */
  }
  for (let start = t.indexOf("{"); start >= 0; start = t.indexOf("{", start + 1)) {
    let depth = 0;
    let inStr = false;
    for (let i = start; i < t.length; i++) {
      const c = t[i];
      if (inStr) {
        if (c === "\\") i++;
        else if (c === '"') inStr = false;
      } else if (c === '"') inStr = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        try {
          return JSON.parse(t.slice(start, i + 1));
        } catch {
          break; // not valid from this brace; try the next one
        }
      }
    }
  }
  throw new S4AiError("no JSON object in model output");
}

/** One structured-JSON call on whichever provider is configured. Parse or validation failures get one retry. */
export async function generateJson<T>(req: JsonRequest<T>): Promise<T> {
  const provider = resolveProvider();
  if (provider === "fake") return req.parse(await Promise.resolve(req.fake()));
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const retryNote = attempt === 0 ? "" : "\n\nYour previous answer could not be parsed as the required JSON object. Reply again with ONLY that one JSON object, nothing before or after it.";
    try {
      const text = provider === "anthropic" ? await anthropicJson(req, retryNote) : await cliJson(req, retryNote);
      return req.parse(extractJson(text));
    } catch (e) {
      lastErr = e;
      if (e instanceof S4AiError && !e.retryable) throw e;
      // transport errors from the CLI/API are S4AiError too; only a parse problem is worth a second try
      if (e instanceof S4AiError && !/JSON|schema|parse/i.test(e.message)) throw e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new S4AiError("model output could not be parsed");
}

async function anthropicJson<T>(req: JsonRequest<T>, retryNote: string): Promise<string> {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [
    ...(req.images ?? []).map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.mime, data: i.data } })),
    { type: "text", text: req.prompt + retryNote },
  ];
  try {
    const r = await call({ system: req.system, tools: false, format: true, schema: req.schema, effort: "medium", messages: [{ role: "user", content }] });
    if ("refusal" in r) throw new S4AiError("the model declined to score this", false);
    return r.text;
  } catch (e) {
    if (e instanceof Anthropic.BadRequestError) throw new S4AiError(`anthropic rejected the scoring request: ${e.message}`, false);
    throw e;
  }
}

function cliJson<T>(req: JsonRequest<T>, retryNote: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const bin = process.env.S4_CLAUDE_BIN?.trim();
    const shell = !bin && process.platform === "win32";
    const sys = "You are a careful assessor. Use the Read tool only to look at image files named in the prompt. Output only the single JSON object requested.";
    const args = ["-p", "--output-format", "json", "--allowedTools", "Read", "--system-prompt", shell ? `"${sys}"` : sys];
    let child;
    try {
      child = spawn(bin || "claude", args, { shell, windowsHide: true, cwd: os.tmpdir() });
    } catch {
      reject(new S4AiError("claude CLI not available", false));
      return;
    }
    let out = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new S4AiError("claude CLI timed out"));
    }, req.timeoutMs ?? 180_000);
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.on("error", () => {
      clearTimeout(timer);
      reject(new S4AiError("claude CLI not available", false));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new S4AiError(`claude CLI exited with ${code}`));
      let text = out;
      try {
        const env = JSON.parse(out) as { result?: unknown };
        if (typeof env.result === "string") text = env.result;
      } catch {
        /* plain text output */
      }
      resolve(text);
    });
    const files = (req.images ?? []).map((i) => cliImagePath(i));
    const imgNote = files.length
      ? `\n\nThe candidate's post image is saved here. Look at it with the Read tool before scoring:\n${files.join("\n")}`
      : "";
    child.stdin.on("error", () => undefined);
    child.stdin.end(`<instructions>\n${req.system}\n</instructions>\n\n${req.prompt}${imgNote}\n\nYour reply must be ONE JSON object that follows this JSON schema exactly (same key names, no extra keys):\n${JSON.stringify(req.schema)}${retryNote}\n\nReply with ONLY that JSON object. No other text.`);
  });
}
