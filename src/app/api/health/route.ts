import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { errorJson, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    await db.execute(sql`select 1`);
    return json({
      ok: true,
      status: "ok",
      time: new Date().toISOString(),
      database: process.env.DATABASE_URL?.trim() ? "postgres" : "pglite",
      version: "1.0.0",
    });
  } catch (error) {
    return errorJson("health_check_failed", 503, { ok: false, message: error instanceof Error ? error.message.slice(0, 120) : "unknown" });
  }
}
