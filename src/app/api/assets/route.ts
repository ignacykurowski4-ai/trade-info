import { errorJson, json } from "@/lib/api";
import { getAssetsList } from "@/lib/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const assets = await getAssetsList();
    return json({ assets, updatedAt: new Date().toISOString() });
  } catch (error) {
    return errorJson("assets_failed", 500, { message: error instanceof Error ? error.message.slice(0, 160) : "unknown" });
  }
}
