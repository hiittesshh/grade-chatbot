import { afterEach, describe, expect, it, vi } from "vitest";
import path from "node:path";

describe("Stage 4 data location", () => {
  const saved = { d: process.env.DATA_DIR, r: process.env.RAILWAY_VOLUME_MOUNT_PATH };
  afterEach(() => {
    if (saved.d === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = saved.d;
    if (saved.r === undefined) delete process.env.RAILWAY_VOLUME_MOUNT_PATH; else process.env.RAILWAY_VOLUME_MOUNT_PATH = saved.r;
    vi.resetModules();
  });

  it("follows RAILWAY_VOLUME_MOUNT_PATH when DATA_DIR is unset", async () => {
    delete process.env.DATA_DIR;
    const vol = path.resolve(path.parse(process.cwd()).root, "some-railway-volume");
    process.env.RAILWAY_VOLUME_MOUNT_PATH = vol;
    vi.resetModules();
    const { DATA_DIR } = await import("@/lib/db");
    expect(DATA_DIR).toBe(vol);
    // the Stage 4 modules import that same constant instead of reading process.env.DATA_DIR themselves
    const fs = await import("node:fs");
    for (const f of ["store", "score-store", "images", "studio"]) {
      const src = fs.readFileSync(path.join(process.cwd(), "src/lib/stage4", `${f}.ts`), "utf8");
      expect(src).toContain('import { DATA_DIR } from "../db"');
      expect(src).not.toMatch(/process\.env\.DATA_DIR/);
    }
  });
});
