import { analyzeInput } from "@/lib/analyze";
import { checkAnalyzeRateLimit, errorJson, getClientIp, json, readJsonBody } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limit = checkAnalyzeRateLimit(ip);
  if (!limit.allowed) {
    return json(
      {
        error: "rate_limited",
        scope: limit.scope,
        retryAfterSec: limit.retryAfterSec,
        message:
          limit.scope === "minute"
            ? "Limit 10 analiz na minutę. Spróbuj ponownie za chwilę."
            : "Limit 100 analiz dziennie. Wróć jutro.",
      },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSec) } },
    );
  }

  const body = await readJsonBody<{ input?: unknown }>(request);
  const input = typeof body?.input === "string" ? body.input.trim() : "";
  if (!input) return errorJson("empty_input", 400, { ok: false, error: "empty_input" });
  if (input.length > 20_000) return errorJson("input_too_long", 400, { ok: false, error: "input_too_long" });

  try {
    const result = await analyzeInput(input);
    return json(result);
  } catch (error) {
    return errorJson("analysis_failed", 500, {
      ok: false,
      diagnostics: { readChars: 0, source: "none", transcript: false, reason: "no_content", note: error instanceof Error ? error.message.slice(0, 120) : "unknown" },
    });
  }
}
