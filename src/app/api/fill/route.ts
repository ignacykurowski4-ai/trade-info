import { errorJson, json, readJsonBody } from "@/lib/api";
import { fillGaps } from "@/lib/fill";
import { getSchedulerState } from "@/lib/state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    const body = await readJsonBody<{ youtubeLimit?: unknown }>(request);
    const rawLimit = Number(body?.youtubeLimit);
    const youtubeLimit = Number.isFinite(rawLimit) && rawLimit >= 0 ? Math.min(20, Math.floor(rawLimit)) : 6;
    const state = getSchedulerState();
    state.fillRunning = true;
    try {
      const summary = await fillGaps({ youtubeLimit });
      state.lastFill = {
        at: new Date().toISOString(),
        updatedMaterials: summary.updatedMaterials,
        sentiments: summary.sentiments,
        dates: summary.dates,
        durationMs: summary.durationMs,
      };
      return json(summary);
    } finally {
      state.fillRunning = false;
    }
  } catch (error) {
    return errorJson("fill_failed", 500, { message: error instanceof Error ? error.message.slice(0, 180) : "unknown" });
  }
}
