import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { assets, type AssetRow, type MaterialRow } from "@/db/schema";
import { getDailyHistory } from "./prices";
import { getMaterialsByAuthor } from "./materials";
import type { TimelineBucket } from "./types";
import { dateKeyDay, dateKeyMonth } from "./util";

export interface MaterialBacktest {
  evaluated: boolean;
  hit: boolean;
  movePct: number | null;
  assetSymbol: string;
  publishedAt: string | null;
}

export interface CreatorStatsData {
  accuracy: number | null;
  hits: number;
  evaluated: number;
  materials: number;
}

const CACHE_TTL_MS = 60 * 60 * 1000;
const NEGATIVE_CACHE_TTL_MS = 10 * 60 * 1000;

declare global {
  // eslint-disable-next-line no-var
  var __tradeInfoBacktestCache: Map<string, { at: number; result: MaterialBacktest }> | undefined;
  // eslint-disable-next-line no-var
  var __tradeInfoAssetMap: { at: number; map: Map<string, AssetRow> } | undefined;
}

function backtestCache(): Map<string, { at: number; result: MaterialBacktest }> {
  if (!globalThis.__tradeInfoBacktestCache) globalThis.__tradeInfoBacktestCache = new Map();
  return globalThis.__tradeInfoBacktestCache;
}

async function getAssetMap(): Promise<Map<string, AssetRow>> {
  const cached = globalThis.__tradeInfoAssetMap;
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.map;
  const db = await getDb();
  const rows = await db.select().from(assets);
  const map = new Map(rows.map((row) => [row.symbol, row]));
  globalThis.__tradeInfoAssetMap = { at: Date.now(), map };
  return map;
}

export function invalidateAssetMap(): void {
  globalThis.__tradeInfoAssetMap = undefined;
}

function notEvaluated(symbol: string, publishedAt: string | null): MaterialBacktest {
  return { evaluated: false, hit: false, movePct: null, assetSymbol: symbol, publishedAt };
}

/**
 * Backtest pojedynczego materiału:
 * kierunek sentymentu vs rzeczywista zmiana ceny 3 sesje później.
 * Ruch poniżej 0,4% to szum (nie liczy się). Brak historii → brak oceny.
 */
export async function evaluateMaterial(
  material: Pick<MaterialRow, "id" | "assetSymbol" | "sentiment" | "publishedAt">,
  assetMap?: Map<string, AssetRow>,
): Promise<MaterialBacktest> {
  const publishedIso = material.publishedAt ? new Date(material.publishedAt).toISOString() : null;
  const base = notEvaluated(material.assetSymbol, publishedIso);
  if (material.sentiment === null || material.sentiment === undefined || material.sentiment === 0 || !material.publishedAt) {
    return base;
  }
  const date = new Date(material.publishedAt);
  if (Number.isNaN(date.getTime())) return base;

  const key = `${material.id}:${material.sentiment}:${date.toISOString()}`;
  const cached = backtestCache().get(key);
  if (cached && Date.now() - cached.at < (cached.result.evaluated ? CACHE_TTL_MS : NEGATIVE_CACHE_TTL_MS)) {
    return cached.result;
  }

  const map = assetMap ?? (await getAssetMap());
  const asset = map.get(material.assetSymbol);
  if (!asset || (!asset.yahooSymbol && !asset.coingeckoId)) {
    const result = { ...base, assetSymbol: material.assetSymbol };
    backtestCache().set(key, { at: Date.now(), result });
    return result;
  }

  const points = await getDailyHistory(asset, "1y");
  if (points.length < 4) {
    const result = { ...base, assetSymbol: material.assetSymbol };
    backtestCache().set(key, { at: Date.now(), result });
    return result;
  }

  const pubDate = date.toISOString().slice(0, 10);
  const startIndex = points.findIndex((p) => p.date >= pubDate);
  if (startIndex < 0) {
    const result = { ...base, assetSymbol: material.assetSymbol };
    backtestCache().set(key, { at: Date.now(), result });
    return result;
  }
  const targetIndex = startIndex + 3;
  if (targetIndex >= points.length) {
    // Za mało sesji po publikacji — wynik może pojawić się później.
    const result = { ...base, assetSymbol: material.assetSymbol };
    backtestCache().set(key, { at: Date.now(), result });
    return result;
  }

  const startClose = points[startIndex].close;
  const targetClose = points[targetIndex].close;
  if (!startClose || startClose <= 0) return base;
  const movePct = ((targetClose - startClose) / startClose) * 100;

  let result: MaterialBacktest;
  if (Math.abs(movePct) < 0.4) {
    // Szum — przewidywanie nie jest oceniane.
    result = { ...base, movePct, assetSymbol: material.assetSymbol };
  } else {
    const expectedUp = material.sentiment > 0;
    const actualUp = movePct > 0;
    result = {
      evaluated: true,
      hit: expectedUp === actualUp,
      movePct,
      assetSymbol: material.assetSymbol,
      publishedAt: publishedIso,
    };
  }
  backtestCache().set(key, { at: Date.now(), result });
  return result;
}

/** Ocena wielu materiałów z ograniczoną równoległością (historia cen jest cache'owana). */
export async function evaluateMaterials(
  rows: Array<Pick<MaterialRow, "id" | "assetSymbol" | "sentiment" | "publishedAt">>,
): Promise<MaterialBacktest[]> {
  const assetMap = await getAssetMap();
  const results = new Array<MaterialBacktest>(rows.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(5, rows.length) }, async () => {
    while (cursor < rows.length) {
      const index = cursor++;
      results[index] = await evaluateMaterial(rows[index], assetMap);
    }
  });
  await Promise.all(workers);
  return results;
}

export function summarizeBacktest(results: MaterialBacktest[], materialsCount = results.length): CreatorStatsData {
  const evaluated = results.filter((r) => r.evaluated);
  const hits = evaluated.filter((r) => r.hit).length;
  return {
    accuracy: evaluated.length ? Math.round((hits / evaluated.length) * 100) : null,
    hits,
    evaluated: evaluated.length,
    materials: materialsCount,
  };
}

/** Skuteczność globalna twórcy: wszystkie jego materiały, każde aktywo. */
export async function getCreatorStats(author: string, platform?: string | null): Promise<CreatorStatsData> {
  const rows = await getMaterialsByAuthor(author, platform ?? null, 500);
  if (!rows.length) return { accuracy: null, hits: 0, evaluated: 0, materials: 0 };
  const results = await evaluateMaterials(rows);
  return summarizeBacktest(results, rows.length);
}

export async function statsForAuthorGroups(
  rows: MaterialRow[],
  keys: Array<{ author: string; platform: string }>,
): Promise<Map<string, CreatorStatsData>> {
  const db = await getDb();
  const out = new Map<string, CreatorStatsData>();
  // Pobierz wszystkie materiały tych twórców jednym zapytaniem, potem pogrupuj.
  const authors = [...new Set(keys.map((k) => k.author))];
  const byAuthor = new Map<string, MaterialRow[]>();
  for (const chunk of chunkArray(authors, 50)) {
    for (const author of chunk) {
      byAuthor.set(author, []);
    }
    // Pojedyncze zapytanie na autora jest prostsze i korzysta z indeksu author;
    // liczba autorów na stronie aktywa jest niewielka, a na /api/creators ładujemy wszystko osobno.
  }
  void db;
  for (const key of keys) {
    if (out.has(`${key.author}|${key.platform}`)) continue;
    const stats = await getCreatorStats(key.author, key.platform);
    out.set(`${key.author}|${key.platform}`, stats);
  }
  void rows;
  return out;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

/**
 * Wykres trafności w czasie: skumulowana linia trafień + liczba ocenionych
 * przewidywań w koszykach (dzień lub miesiąc).
 */
export async function buildTimeline(rows: MaterialRow[], bucket: "day" | "month"): Promise<TimelineBucket[]> {
  const eligible = rows
    .filter((r) => r.publishedAt && r.sentiment !== null && r.sentiment !== 0)
    .sort((a, b) => new Date(a.publishedAt!).getTime() - new Date(b.publishedAt!).getTime());
  if (!eligible.length) return [];

  const results = await evaluateMaterials(eligible);
  const buckets = new Map<string, { evaluated: number; hits: number; at: number }>();
  eligible.forEach((row, index) => {
    const result = results[index];
    if (!result?.evaluated) return;
    const date = new Date(row.publishedAt!);
    const key = bucket === "day" ? dateKeyDay(date) : dateKeyMonth(date);
    const entry = buckets.get(key) ?? { evaluated: 0, hits: 0, at: date.getTime() };
    entry.evaluated++;
    if (result.hit) entry.hits++;
    buckets.set(key, entry);
  });

  let cumulativeEvaluated = 0;
  let cumulativeHits = 0;
  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => {
      cumulativeEvaluated += value.evaluated;
      cumulativeHits += value.hits;
      return {
        key,
        label: key,
        evaluated: value.evaluated,
        hits: value.hits,
        cumulativeAccuracy: Math.round((cumulativeHits / cumulativeEvaluated) * 100),
      };
    });
}
