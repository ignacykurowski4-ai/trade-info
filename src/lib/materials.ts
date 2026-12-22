import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { assets, materials, type MaterialRow } from "@/db/schema";
import type { MaterialView } from "./types";
import { safeJsonArray, toIso } from "./util";

export function rowToMaterialView(row: MaterialRow): MaterialView {
  return {
    id: row.id,
    assetSymbol: row.assetSymbol,
    platform: row.platform,
    url: row.url,
    title: row.title,
    author: row.author,
    authorUrl: row.authorUrl,
    description: row.description,
    sentiment: row.sentiment,
    sentimentMethod: row.sentimentMethod,
    reason: row.reason,
    reasons: safeJsonArray(row.reasons),
    engagement: row.engagement,
    publishedAt: toIso(row.publishedAt),
    createdAt: toIso(row.createdAt) ?? new Date().toISOString(),
  };
}

export async function getMaterialsByUrl(url: string): Promise<MaterialRow[]> {
  const db = await getDb();
  return db.select().from(materials).where(eq(materials.url, url)).orderBy(materials.id);
}

export async function getMaterialsByAuthor(author: string, platform?: string | null, limit = 300): Promise<MaterialRow[]> {
  const db = await getDb();
  if (platform) {
    return db
      .select()
      .from(materials)
      .where(and(eq(materials.author, author), eq(materials.platform, platform)))
      .orderBy(sql`${materials.publishedAt} DESC NULLS LAST, ${materials.id} DESC`)
      .limit(limit);
  }
  return db
    .select()
    .from(materials)
    .where(eq(materials.author, author))
    .orderBy(sql`${materials.publishedAt} DESC NULLS LAST, ${materials.id} DESC`)
    .limit(limit);
}

export async function materialExists(url: string, assetSymbol: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .select({ id: materials.id })
    .from(materials)
    .where(and(eq(materials.url, url), eq(materials.assetSymbol, assetSymbol)))
    .limit(1);
  return rows.length > 0;
}

export async function assetExists(symbol: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db.select({ symbol: assets.symbol }).from(assets).where(eq(assets.symbol, symbol)).limit(1);
  return rows.length > 0;
}
