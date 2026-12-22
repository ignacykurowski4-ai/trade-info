import { errorJson, json } from "@/lib/api";
import { getStatus } from "@/lib/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return json(await getStatus());
  } catch (error) {
    return errorJson("status_failed", 500, { message: error instanceof Error ? error.message.slice(0, 160) : "unknown" });
  }
}
