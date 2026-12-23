import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { checkStage2 } from "@/lib/stage2-health";

const servers: http.Server[] = [];
function serve(status: number): Promise<string> {
  return new Promise((resolve) => {
    const s = http.createServer((_q, r) => r.writeHead(status).end("x"));
    servers.push(s);
    s.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`));
  });
}
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  delete process.env.HEALTH_REQUIRE_STAGE2;
  delete process.env.STAGE2_URL;
});

describe("checkStage2", () => {
  it("is skipped unless HEALTH_REQUIRE_STAGE2=1", async () => {
    process.env.STAGE2_URL = "http://127.0.0.1:1";
    expect(await checkStage2()).toEqual({ ok: true, required: false });
  });
  it("passes when Stage 2 answers", async () => {
    process.env.HEALTH_REQUIRE_STAGE2 = "1";
    process.env.STAGE2_URL = await serve(200);
    expect(await checkStage2()).toEqual({ ok: true, required: true });
  });
  it("fails on a 500 and when nothing listens", async () => {
    process.env.HEALTH_REQUIRE_STAGE2 = "1";
    process.env.STAGE2_URL = await serve(500);
    expect((await checkStage2()).ok).toBe(false);
    process.env.STAGE2_URL = "http://127.0.0.1:1";
    expect((await checkStage2(500)).ok).toBe(false);
  });
});
