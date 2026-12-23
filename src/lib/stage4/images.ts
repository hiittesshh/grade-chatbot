import fs from "node:fs";
import path from "node:path";
import type { ChatImage } from "./ai";
import { DATA_DIR } from "../db";

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;
export type ImageMime = keyof typeof EXT;

const dataDir = () => DATA_DIR;

/** Detect the real type from the file's first bytes; the client-declared type is not trusted. */
export function sniffImage(b: Uint8Array): ImageMime | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

/** Saves under DATA_DIR/stage4-uploads/<session>/<id>.<ext> and returns the path relative to DATA_DIR. */
export function saveImage(sessionId: string, id: string, mime: ImageMime, bytes: Uint8Array): string {
  const rel = path.join("stage4-uploads", sessionId, `${id}.${EXT[mime]}`);
  const abs = path.join(dataDir(), rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, bytes);
  return rel;
}

export function mimeOfPath(rel: string): ImageMime {
  const e = path.extname(rel).slice(1);
  return e === "png" ? "image/png" : e === "webp" ? "image/webp" : "image/jpeg";
}

export function readImage(rel: string): Buffer | null {
  try {
    return fs.readFileSync(path.join(dataDir(), rel));
  } catch {
    return null;
  }
}

export function loadChatImage(rel: string | null): ChatImage | undefined {
  if (!rel) return undefined;
  const buf = readImage(rel);
  return buf ? { mime: mimeOfPath(rel), data: buf.toString("base64") } : undefined;
}

export function removeImage(rel: string): void {
  fs.rmSync(path.join(dataDir(), rel), { force: true });
}
