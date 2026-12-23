import { proxyToStage2 } from "@/lib/stage2-proxy";

// Stage 2 (Python) runs behind this handler. See src/lib/stage2-proxy.ts.
export const dynamic = "force-dynamic";

export const GET = proxyToStage2;
export const HEAD = proxyToStage2;
export const POST = proxyToStage2;
