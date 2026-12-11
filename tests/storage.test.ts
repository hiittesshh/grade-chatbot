import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DATA_DIR } from "@/lib/db";
import { storageStatus } from "@/lib/storage-check";

const KEYS = ["RAILWAY_ENVIRONMENT", "RAILWAY_ENVIRONMENT_NAME", "RAILWAY_PROJECT_ID", "RAILWAY_VOLUME_MOUNT_PATH"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("storage check (data must survive deploys)", () => {
  it("is fine off Railway, where the disk is permanent", () => {
    for (const k of KEYS) delete process.env[k];
    expect(storageStatus().persistent).toBe(true);
  });

  it("fails on Railway with no volume attached", () => {
    process.env.RAILWAY_ENVIRONMENT = "production";
    delete process.env.RAILWAY_VOLUME_MOUNT_PATH;
    const s = storageStatus();
    expect(s.persistent).toBe(false);
    if (!s.persistent) expect(s.problem).toMatch(/No Railway volume is attached/);
  });

  it("fails when the data folder is outside the volume", () => {
    process.env.RAILWAY_ENVIRONMENT = "production";
    process.env.RAILWAY_VOLUME_MOUNT_PATH = path.join(path.parse(DATA_DIR).root, "some-other-volume");
    const s = storageStatus();
    expect(s.persistent).toBe(false);
    if (!s.persistent) expect(s.problem).toMatch(/outside the volume/);
  });

  it("passes when the data folder is on the volume", () => {
    process.env.RAILWAY_ENVIRONMENT = "production";
    process.env.RAILWAY_VOLUME_MOUNT_PATH = DATA_DIR;
    expect(storageStatus().persistent).toBe(true);
    process.env.RAILWAY_VOLUME_MOUNT_PATH = path.dirname(DATA_DIR);
    expect(storageStatus().persistent).toBe(true);
  });
});
