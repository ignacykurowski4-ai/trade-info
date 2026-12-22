import { errorJson, json } from "@/lib/api";
import { getAssetDetail } from "@/lib/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ symbol: string }> }) {
  try {
    const { symbol } = await context.params;
    const url = new URL(request.url);
    const detail = await getAssetDetail(symbol, {
      period: url.searchParams.get("period"),
      platform: url.searchParams.get("platform"),
      addedAt: url.searchParams.get("addedAt"),
      addedPrice: url.searchParams.get("addedPrice"),
      chart: url.searchParams.get("chart"),
    });
    if (!detail) return errorJson("asset_not_found", 404, { symbol: symbol.toUpperCase() });
    return json(detail);
  } catch (error) {
    return errorJson("asset_detail_failed", 500, { message: error instanceof Error ? error.message.slice(0, 160) : "unknown" });
  }
}
