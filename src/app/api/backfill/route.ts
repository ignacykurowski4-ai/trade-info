import { checkToken, errorJson, json, parseSymbolsParam } from "@/lib/api";
import { runBackfillTask } from "@/lib/scheduler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 900;

export async function POST(request: Request) {
  const auth = checkToken(request, "BACKFILL_TOKEN");
  if (!auth.ok) return errorJson("unauthorized", 401);

  const symbols = parseSymbolsParam(request);
  try {
    const summary = await runBackfillTask(symbols);
    if (!summary) return errorJson("backfill_already_running", 409);
    return json(summary);
  } catch (error) {
    return errorJson("backfill_failed", 500, { message: error instanceof Error ? error.message.slice(0, 180) : "unknown" });
  }
}
