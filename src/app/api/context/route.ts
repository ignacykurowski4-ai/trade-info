import { errorJson, json } from "@/lib/api";
import { getContext } from "@/lib/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const symbol = url.searchParams.get("symbol");
    if (!symbol) return errorJson("symbol_required", 400);
    const data = await getContext({
      symbol,
      url: url.searchParams.get("url"),
      author: url.searchParams.get("author"),
      platform: url.searchParams.get("platform"),
    });
    if (!data) return errorJson("symbol_required", 400);
    return json(data);
  } catch (error) {
    return errorJson("context_failed", 500, { message: error instanceof Error ? error.message.slice(0, 160) : "unknown" });
  }
}
