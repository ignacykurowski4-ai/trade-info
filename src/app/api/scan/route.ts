import { checkToken, errorJson, json, parseSymbolsParam } from "@/lib/api";
import { scanAllAssets } from "@/lib/scan";
import { getSchedulerState } from "@/lib/state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 900;

export async function GET(request: Request) {
  const auth = checkToken(request, "SCAN_TOKEN");
  if (!auth.ok) return errorJson("unauthorized", 401);

  const symbols = parseSymbolsParam(request);
  try {
    const summary = await scanAllAssets({ symbols });
    const state = getSchedulerState();
    state.lastScan = {
      at: summary.finishedAt,
      added: summary.added,
      durationMs: summary.durationMs,
      errors: summary.errors.length,
      assets: summary.assets,
    };
    return json(summary);
  } catch (error) {
    return errorJson("scan_failed", 500, { message: error instanceof Error ? error.message.slice(0, 180) : "unknown" });
  }
}
