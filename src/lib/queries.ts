import { and, desc, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { getDb, getSetting } from "@/db";
import { assets, materials, type AssetRow, type MaterialRow } from "@/db/schema";
import { getAiStatus } from "./ai";
import { buildTimeline, evaluateMaterials, getCreatorStats, summarizeBacktest, type CreatorStatsData } from "./backtest";
import { CATALOG, DEFINITION_BY_SYMBOL } from "./catalog";
import { detectLanguage } from "./language";
import { getMaterialsByAuthor, rowToMaterialView } from "./materials";
import { getDailyHistory, refreshPrices } from "./prices";
import { getSchedulerState } from "./state";
import { sentimentLabelKey } from "./sentiment";
import type { AnalysisAsset, Lang, MaterialView, Period, SentimentLabelKey, TimelineBucket } from "./types";
import { clamp, safeJsonArray, toIso } from "./util";

const CATALOG_ORDER = new Map(CATALOG.map((a, index) => [a.symbol, index]));
const CREATOR_PLATFORMS = ["youtube", "tiktok", "instagram", "x", "bluesky"];
const VIDEO_PLATFORMS = new Set(["youtube", "tiktok", "instagram"]);

function effectiveDate(row: MaterialRow): number {
  return new Date(row.publishedAt ?? row.createdAt).getTime();
}

function canonicalPlatformFilter(platform: string | null | undefined): string | null {
  if (!platform) return null;
  const value = platform.trim().toLowerCase();
  if (!value || value === "all") return null;
  return value;
}

function matchesPlatform(platform: string, filter: string | null): boolean {
  if (!filter) return true;
  if (filter === "web") return platform === "web" || platform === "manual";
  return platform === filter;
}

export interface AssetListItem {
  symbol: string;
  name: string;
  kind: string;
  market: string;
  price: number | null;
  change24h: number | null;
  priceUpdatedAt: string | null;
  lastScanAt: string | null;
  materials: number;
  isCatalog: boolean;
}

/** Lista aktywów z cenami i licznikiem materiałów. Ceny odświeżane z TTL 5 min. */
export async function getAssetsList(): Promise<AssetListItem[]> {
  await refreshPrices({ waitMs: 7000 }).catch(() => undefined);
  const db = await getDb();
  const [assetRows, counts] = await Promise.all([
    db.select().from(assets),
    db
      .select({ symbol: materials.assetSymbol, cnt: sql<number>`count(*)::int` })
      .from(materials)
      .groupBy(materials.assetSymbol),
  ]);
  const countMap = new Map(counts.map((c) => [c.symbol, Number(c.cnt) || 0]));
  const items: AssetListItem[] = assetRows.map((asset) => ({
    symbol: asset.symbol,
    name: asset.name,
    kind: asset.kind,
    market: asset.market,
    price: asset.price,
    change24h: asset.change24h,
    priceUpdatedAt: toIso(asset.priceUpdatedAt),
    lastScanAt: toIso(asset.lastScanAt),
    materials: countMap.get(asset.symbol) ?? 0,
    isCatalog: CATALOG_ORDER.has(asset.symbol),
  }));
  items.sort((a, b) => {
    const ac = CATALOG_ORDER.get(a.symbol);
    const bc = CATALOG_ORDER.get(b.symbol);
    if (ac !== undefined && bc !== undefined) return ac - bc;
    if (ac !== undefined) return -1;
    if (bc !== undefined) return 1;
    return b.materials - a.materials || a.symbol.localeCompare(b.symbol);
  });
  return items;
}

export interface AssetDetailParams {
  period?: string | null;
  platform?: string | null;
  addedAt?: string | null;
  addedPrice?: string | null;
  chart?: string | null;
}

export interface AssetAuthorView {
  author: string;
  authorUrl: string | null;
  platform: string;
  materials: number;
  engagement: number;
  sentiment: number | null;
  global: CreatorStatsData;
}

export interface AssetDetail {
  symbol: string;
  name: string;
  kind: string;
  market: string;
  isCatalog: boolean;
  price: number | null;
  change24h: number | null;
  priceUpdatedAt: string | null;
  materialsTotal: number;
  period: Period;
  platform: string;
  stats: {
    total: number;
    videos: number;
    positive: number;
    negative: number;
    neutral: number;
    unscored: number;
    overall: number | null;
    labelKey: SentimentLabelKey;
  };
  latestReason: string | null;
  materials: MaterialView[];
  authors: AssetAuthorView[];
  timeline: TimelineBucket[];
  bucket: "day" | "month";
  since: {
    addedAt: string | null;
    addedPrice: number | null;
    currentPrice: number | null;
    changePct: number | null;
  } | null;
  chart?: Array<{ date: string; close: number }>;
}

function sentimentBuckets(rows: Array<Pick<MaterialRow, "sentiment" | "platform">>) {
  let positive = 0;
  let negative = 0;
  let neutral = 0;
  let unscored = 0;
  let videos = 0;
  let sum = 0;
  let scored = 0;
  for (const row of rows) {
    if (VIDEO_PLATFORMS.has(row.platform)) videos++;
    if (row.sentiment === null || row.sentiment === undefined) {
      unscored++;
      continue;
    }
    scored++;
    sum += row.sentiment;
    if (row.sentiment > 0.15) positive++;
    else if (row.sentiment < -0.15) negative++;
    else neutral++;
  }
  const overall = scored ? Math.round((sum / scored) * 1000) / 1000 : null;
  return {
    total: rows.length,
    videos,
    positive,
    negative,
    neutral,
    unscored,
    overall,
    labelKey: sentimentLabelKey(overall),
  };
}

/** Karta aktywa: statystyki okresu, wykres trafności, najpopularniejsze materiały, autorzy. */
export async function getAssetDetail(symbolRaw: string, params: AssetDetailParams): Promise<AssetDetail | null> {
  const symbol = symbolRaw.trim().toUpperCase();
  if (!symbol) return null;
  await refreshPrices({ waitMs: 2500 }).catch(() => undefined);

  const db = await getDb();
  const assetRows = await db.select().from(assets).where(eq(assets.symbol, symbol)).limit(1);
  const asset = assetRows[0];
  if (!asset) return null;

  const rawPeriod = (params.period ?? "30d").toLowerCase();
  const period: Period = ["24h", "7d", "30d", "all", "since"].includes(rawPeriod) ? (rawPeriod as Period) : "30d";
  const platform = canonicalPlatformFilter(params.platform) ?? "all";

  const addedAtDate = (() => {
    if (!params.addedAt) return null;
    const asNumber = Number(params.addedAt);
    const date = Number.isFinite(asNumber) && /^\d+$/.test(params.addedAt.trim())
      ? new Date(asNumber > 1e12 ? asNumber : asNumber * 1000)
      : new Date(params.addedAt);
    return Number.isNaN(date.getTime()) ? null : date;
  })();
  const addedPriceNum = (() => {
    if (params.addedPrice === null || params.addedPrice === undefined || params.addedPrice === "") return null;
    const value = Number(params.addedPrice);
    return Number.isFinite(value) && value > 0 ? value : null;
  })();

  const now = Date.now();
  let cutoff: number | null = null;
  if (period === "24h") cutoff = now - 24 * 60 * 60 * 1000;
  else if (period === "7d") cutoff = now - 7 * 24 * 60 * 60 * 1000;
  else if (period === "30d") cutoff = now - 30 * 24 * 60 * 60 * 1000;
  else if (period === "since") cutoff = addedAtDate ? addedAtDate.getTime() : null;

  const allRows = await db
    .select()
    .from(materials)
    .where(eq(materials.assetSymbol, symbol))
    .orderBy(desc(sql`COALESCE(${materials.publishedAt}, ${materials.createdAt})`), desc(materials.id));

  const periodRows = allRows.filter((row) => {
    if (!matchesPlatform(row.platform, platform === "all" ? null : platform)) return false;
    if (cutoff !== null && effectiveDate(row) < cutoff) return false;
    return true;
  });

  const stats = sentimentBuckets(periodRows);
  const latestReasonRow = allRows.find((row) => row.reason && row.reason.trim().length > 0);

  // Najpopularniejsze materiały: po zaangażowaniu (null na końcu), potem najnowsze.
  const popular = [...periodRows]
    .sort((a, b) => (b.engagement ?? -1) - (a.engagement ?? -1) || effectiveDate(b) - effectiveDate(a))
    .slice(0, 8)
    .map(rowToMaterialView);

  // Autorzy w wybranym okresie: liczba materiałów, zaangażowanie, sentyment, skuteczność globalna.
  const authorGroups = new Map<string, { author: string; authorUrl: string | null; platform: string; rows: MaterialRow[] }>();
  for (const row of periodRows) {
    if (!row.author || !row.author.trim()) continue;
    const key = `${row.author}|${row.platform}`;
    const group = authorGroups.get(key) ?? { author: row.author, authorUrl: null, platform: row.platform, rows: [] };
    group.rows.push(row);
    if (!group.authorUrl && row.authorUrl) group.authorUrl = row.authorUrl;
    authorGroups.set(key, group);
  }
  const authorCandidates = [...authorGroups.values()]
    .map((group) => {
      const sentiments = group.rows.map((r) => r.sentiment).filter((v): v is number => v !== null && v !== undefined);
      return {
        ...group,
        materials: group.rows.length,
        engagement: group.rows.reduce((sum, r) => sum + (r.engagement ?? 0), 0),
        sentiment: sentiments.length ? Math.round((sentiments.reduce((a, b) => a + b, 0) / sentiments.length) * 1000) / 1000 : null,
      };
    })
    .sort((a, b) => b.materials - a.materials || b.engagement - a.engagement || a.author.localeCompare(b.author))
    .slice(0, 10);

  const authors: AssetAuthorView[] = [];
  for (const candidate of authorCandidates) {
    const global = await getCreatorStats(candidate.author, candidate.platform);
    authors.push({
      author: candidate.author,
      authorUrl: candidate.authorUrl,
      platform: candidate.platform,
      materials: candidate.materials,
      engagement: candidate.engagement,
      sentiment: candidate.sentiment,
      global,
    });
  }

  // Bucket wykresu: dzień dla 24 h / 7 dni, miesiąc dla dłuższych okresów.
  let bucket: "day" | "month" = "month";
  if (period === "24h" || period === "7d") bucket = "day";
  else if (period === "since" && addedAtDate) bucket = now - addedAtDate.getTime() <= 7 * 24 * 60 * 60 * 1000 ? "day" : "month";
  const timeline = await buildTimeline(periodRows, bucket);

  const since = addedAtDate
    ? {
        addedAt: addedAtDate.toISOString(),
        addedPrice: addedPriceNum,
        currentPrice: asset.price,
        changePct:
          addedPriceNum !== null && asset.price !== null && addedPriceNum > 0
            ? Math.round(((asset.price - addedPriceNum) / addedPriceNum) * 10000) / 100
            : null,
      }
    : null;

  const detail: AssetDetail = {
    symbol: asset.symbol,
    name: asset.name,
    kind: asset.kind,
    market: asset.market,
    isCatalog: CATALOG_ORDER.has(asset.symbol),
    price: asset.price,
    change24h: asset.change24h,
    priceUpdatedAt: toIso(asset.priceUpdatedAt),
    materialsTotal: allRows.length,
    period,
    platform,
    stats,
    latestReason: latestReasonRow?.reason ?? null,
    materials: popular,
    authors,
    timeline,
    bucket,
    since,
  };

  if (params.chart === "1") {
    const def = DEFINITION_BY_SYMBOL.get(asset.symbol);
    const history = await getDailyHistory(
      { symbol: asset.symbol, yahooSymbol: asset.yahooSymbol ?? def?.yahooSymbol ?? null, coingeckoId: asset.coingeckoId ?? def?.coingeckoId ?? null },
      "3mo",
    );
    detail.chart = history.map((p) => ({ date: p.date, close: p.close }));
  }
  return detail;
}

export interface ContextResponse {
  symbol: string;
  materials: MaterialView[];
  summary: {
    count: number;
    overall: number | null;
    labelKey: SentimentLabelKey;
    positive: number;
    negative: number;
    neutral: number;
    unscored: number;
  };
  creator: {
    author: string;
    authorUrl: string | null;
    platform: string | null;
    stats: CreatorStatsData;
  } | null;
}

/** Inne materiały o aktywie + ocena autora filmu (GET /api/context). */
export async function getContext(params: {
  symbol?: string | null;
  url?: string | null;
  author?: string | null;
  platform?: string | null;
}): Promise<ContextResponse | null> {
  const symbol = (params.symbol ?? "").trim().toUpperCase();
  if (!symbol) return null;
  const db = await getDb();

  const baseConditions = [eq(materials.assetSymbol, symbol)];
  if (params.url) baseConditions.push(ne(materials.url, params.url));
  const otherRows = await db
    .select()
    .from(materials)
    .where(and(...baseConditions))
    .orderBy(desc(sql`COALESCE(${materials.publishedAt}, ${materials.createdAt})`), desc(materials.id));

  const summaryBuckets = sentimentBuckets(otherRows);
  const listed = otherRows.slice(0, 8).map(rowToMaterialView);

  let creator: ContextResponse["creator"] = null;
  const author = params.author?.trim();
  if (author) {
    const platform = params.platform?.trim() || null;
    const authorRows = await getMaterialsByAuthor(author, platform, 10);
    const stats = await getCreatorStats(author, platform);
    const authorUrl = authorRows.find((r) => r.authorUrl)?.authorUrl ?? null;
    creator = {
      author,
      authorUrl,
      platform,
      stats,
    };
  }

  return {
    symbol,
    materials: listed,
    summary: {
      count: summaryBuckets.total,
      overall: summaryBuckets.overall,
      labelKey: summaryBuckets.labelKey,
      positive: summaryBuckets.positive,
      negative: summaryBuckets.negative,
      neutral: summaryBuckets.neutral,
      unscored: summaryBuckets.unscored,
    },
    creator,
  };
}

export interface CreatorView {
  author: string;
  authorUrl: string | null;
  platform: string;
  materials: number;
  accuracy: number | null;
  hits: number;
  evaluated: number;
  assets: Array<{ symbol: string; name: string; count: number }>;
  recent: Array<{
    symbol: string;
    name: string;
    title: string | null;
    url: string;
    platform: string;
    sentiment: number | null;
    reason: string | null;
    publishedAt: string | null;
    createdAt: string;
    engagement: number | null;
  }>;
}

/** Ranking twórców w wybranym języku (detekcja z tytułów/opisów). */
export async function getCreators(lang: Lang): Promise<CreatorView[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(materials)
    .where(inArray(materials.platform, CREATOR_PLATFORMS))
    .orderBy(desc(sql`COALESCE(${materials.publishedAt}, ${materials.createdAt})`), desc(materials.id));

  const assetRows = await db.select({ symbol: assets.symbol, name: assets.name }).from(assets);
  const assetNames = new Map(assetRows.map((a) => [a.symbol, a.name]));

  const groups = new Map<string, MaterialRow[]>();
  for (const row of rows) {
    const author = row.author?.trim();
    if (!author) continue;
    const key = `${author}|${row.platform}`;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }

  const creators: CreatorView[] = [];
  for (const [key, groupRows] of groups) {
    const [author, platform] = key.split("|");
    // Język: słowa funkcyjne + znaki diakrytyczne z tytułów i opisów (max 8 najnowszych materiałów).
    const sample = groupRows
      .slice(0, 8)
      .map((r) => `${r.title ?? ""} ${(r.description ?? "").slice(0, 500)}`)
      .join("\n")
      .slice(0, 8000);
    if (detectLanguage(sample) !== lang) continue;

    const results = await evaluateMaterials(groupRows);
    const stats = summarizeBacktest(results, groupRows.length);

    const assetCounts = new Map<string, number>();
    for (const row of groupRows) assetCounts.set(row.assetSymbol, (assetCounts.get(row.assetSymbol) ?? 0) + 1);
    const creatorAssets = [...assetCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 10)
      .map(([symbol, count]) => ({ symbol, name: assetNames.get(symbol) ?? DEFINITION_BY_SYMBOL.get(symbol)?.name ?? symbol, count }));

    const recent = groupRows
      .filter((r) => r.sentiment !== null || r.reason)
      .slice(0, 6)
      .map((r) => ({
        symbol: r.assetSymbol,
        name: assetNames.get(r.assetSymbol) ?? DEFINITION_BY_SYMBOL.get(r.assetSymbol)?.name ?? r.assetSymbol,
        title: r.title,
        url: r.url,
        platform: r.platform,
        sentiment: r.sentiment,
        reason: r.reason,
        publishedAt: toIso(r.publishedAt),
        createdAt: toIso(r.createdAt) ?? new Date().toISOString(),
        engagement: r.engagement,
      }));

    creators.push({
      author,
      authorUrl: groupRows.find((r) => r.authorUrl)?.authorUrl ?? null,
      platform,
      materials: groupRows.length,
      accuracy: stats.accuracy,
      hits: stats.hits,
      evaluated: stats.evaluated,
      assets: creatorAssets,
      recent,
    });
  }

  creators.sort((a, b) => {
    if (a.accuracy === null && b.accuracy === null) return b.materials - a.materials || a.author.localeCompare(b.author);
    if (a.accuracy === null) return 1;
    if (b.accuracy === null) return -1;
    return b.accuracy - a.accuracy || b.evaluated - a.evaluated || b.materials - a.materials || a.author.localeCompare(b.author);
  });
  return creators;
}

export interface StatusResponse {
  ok: true;
  now: string;
  counts: {
    assets: number;
    catalogAssets: number;
    dynamicAssets: number;
    materials: number;
    creators: number;
    missingDates: number;
    missingSentiment: number;
  };
  byPlatform: Record<string, number>;
  ai: Awaited<ReturnType<typeof getAiStatus>>;
  scheduler: ReturnType<typeof getSchedulerState>;
  settings: {
    lastScanAt: string | null;
    lastChannelRefreshAt: string | null;
  };
}

export async function getStatus(): Promise<StatusResponse> {
  const db = await getDb();
  const [assetRows, platformRows, creatorRows, missingDatesRows, missingSentimentRows, lastScanAt, lastChannelRefreshAt] = await Promise.all([
    db.select({ symbol: assets.symbol }).from(assets),
    db
      .select({ platform: materials.platform, cnt: sql<number>`count(*)::int` })
      .from(materials)
      .groupBy(materials.platform),
    db
      .select({ cnt: sql<number>`count(distinct ${materials.author})::int` })
      .from(materials)
      .where(and(isNotNull(materials.author), inArray(materials.platform, CREATOR_PLATFORMS))),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(materials)
      .where(sql`${materials.publishedAt} IS NULL`),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(materials)
      .where(or(sql`${materials.sentiment} IS NULL`, eq(materials.sentimentMethod, "none"))),
    getSetting("last_scan_at"),
    getSetting("last_channel_refresh_at"),
  ]);

  const byPlatform: Record<string, number> = {};
  let total = 0;
  for (const row of platformRows) {
    byPlatform[row.platform] = Number(row.cnt) || 0;
    total += Number(row.cnt) || 0;
  }
  const catalogCount = assetRows.filter((a) => CATALOG_ORDER.has(a.symbol)).length;

  return {
    ok: true,
    now: new Date().toISOString(),
    counts: {
      assets: assetRows.length,
      catalogAssets: catalogCount,
      dynamicAssets: assetRows.length - catalogCount,
      materials: total,
      creators: Number(creatorRows[0]?.cnt) || 0,
      missingDates: Number(missingDatesRows[0]?.cnt) || 0,
      missingSentiment: Number(missingSentimentRows[0]?.cnt) || 0,
    },
    byPlatform,
    ai: await getAiStatus(),
    scheduler: getSchedulerState(),
    settings: {
      lastScanAt,
      lastChannelRefreshAt,
    },
  };
}

/** Analiza zapisana wcześniej (do cache na kliencie / podglądu). */
export function materialToAnalysis(row: MaterialRow, name: string, kind: string, market: string): AnalysisAsset {
  const sentiment = row.sentiment;
  return {
    symbol: row.assetSymbol,
    name,
    kind,
    market,
    sentiment,
    reason: row.reason,
    reasons: safeJsonArray(row.reasons),
    method: (row.sentimentMethod === "claude" || row.sentimentMethod === "lexicon" ? row.sentimentMethod : "none") as AnalysisAsset["method"],
  };
}

export function normalizePrice(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value * 10000) / 10000 : null;
}

export { clamp };
