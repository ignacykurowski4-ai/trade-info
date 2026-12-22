import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { assets, materials, type MaterialRow } from "@/db/schema";
import { CATALOG_BY_SYMBOL, DEFINITION_BY_SYMBOL } from "./catalog";
import {
  extractFirstUrl,
  fetchContent,
  parseInputUrl,
  textContent,
  type FetchedContent,
} from "./content";
import { detectAssets, type DetectedAsset } from "./detect";
import { askAiForAnalysis, isAiAvailable, AiLimitError } from "./ai";
import { heuristicReasons, oneLineReason, relevantFragment, scoreWithLexicon } from "./sentiment";
import { rowToMaterialView } from "./materials";
import type { AnalysisAsset, Diagnostics } from "./types";
import { clamp, errorMessage, truncate } from "./util";

export interface AnalyzeResult {
  ok: boolean;
  cached: boolean;
  input: string;
  material: {
    title: string | null;
    author: string | null;
    authorUrl: string | null;
    platform: string;
    url: string;
    publishedAt: string | null;
    engagement: number | null;
  } | null;
  assets: AnalysisAsset[];
  diagnostics: Diagnostics;
  error?: "no_content" | "no_match" | "empty_input";
}

interface PreparedAsset extends AnalysisAsset {
  yahooSymbol: string | null;
  coingeckoId: string | null;
  catalog: boolean;
  dynamic: boolean;
}

function emptyDiagnostics(reason: Diagnostics["reason"], note?: string): Diagnostics {
  return { readChars: 0, source: "none", transcript: false, reason, note };
}

function titleCaseSymbol(symbol: string): string {
  return symbol.toUpperCase();
}

async function buildCachedResult(input: string, rows: MaterialRow[], canonicalUrl: string): Promise<AnalyzeResult | null> {
  const rich = rows.some(
    (row) => row.sentiment !== null || row.sentimentMethod !== "none" || Boolean(row.reasons && row.reasons.length > 2),
  );
  if (!rich) return null;

  const db = await getDb();
  const allAssets = await db.select().from(assets);
  const assetMap = new Map(allAssets.map((a) => [a.symbol, a]));
  const views = rows.slice(0, 8);
  const first = views[0];
  const assetsResult: AnalysisAsset[] = views.map((row) => ({
    symbol: row.assetSymbol,
    name: assetMap.get(row.assetSymbol)?.name ?? DEFINITION_BY_SYMBOL.get(row.assetSymbol)?.name ?? row.assetSymbol,
    kind: assetMap.get(row.assetSymbol)?.kind ?? "other",
    market: assetMap.get(row.assetSymbol)?.market ?? "other",
    sentiment: row.sentiment,
    reason: row.reason,
    reasons: rowToMaterialView(row).reasons,
    method: (row.sentimentMethod === "claude" || row.sentimentMethod === "lexicon" ? row.sentimentMethod : "none") as AnalysisAsset["method"],
  }));
  const readChars = rows.reduce((max, row) => Math.max(max, (row.title?.length ?? 0) + (row.description?.length ?? 0)), 0);
  return {
    ok: assetsResult.length > 0,
    cached: true,
    input,
    material: {
      title: first.title,
      author: first.author,
      authorUrl: first.authorUrl,
      platform: first.platform,
      url: canonicalUrl,
      publishedAt: first.publishedAt ? new Date(first.publishedAt).toISOString() : null,
      engagement: first.engagement,
    },
    assets: assetsResult,
    diagnostics: {
      readChars,
      source: "cache",
      transcript: false,
      reason: assetsResult.length ? "cached" : "no_match",
    },
  };
}

async function ensureDynamicAsset(asset: PreparedAsset): Promise<boolean> {
  const db = await getDb();
  const existing = await db.select({ symbol: assets.symbol }).from(assets).where(eq(assets.symbol, asset.symbol)).limit(1);
  if (existing.length) return false;
  const catalog = CATALOG_BY_SYMBOL.get(asset.symbol);
  if (catalog) return false;
  const def = DEFINITION_BY_SYMBOL.get(asset.symbol);
  await db
    .insert(assets)
    .values({
      symbol: asset.symbol,
      name: asset.name || def?.name || asset.symbol,
      // Aktywa spoza katalogu zawsze powstają jako kind = "other".
      kind: "other",
      market: "other",
      yahooSymbol: def?.yahooSymbol ?? asset.yahooSymbol ?? null,
      coingeckoId: def?.coingeckoId ?? asset.coingeckoId ?? null,
    })
    .onConflictDoNothing();
  return true;
}

function fromAiAsset(asset: Awaited<ReturnType<typeof askAiForAnalysis>>[number]): PreparedAsset {
  const inCatalog = CATALOG_BY_SYMBOL.has(asset.symbol);
  return {
    ...asset,
    kind: inCatalog ? asset.kind : "other",
    market: inCatalog ? asset.market : "other",
    catalog: inCatalog,
    dynamic: !inCatalog,
  };
}

/**
 * Pełna analiza linku lub tekstu.
 * 1. Pobranie treści (oEmbed → strona/API → InnerTube → Jina).
 * 2. Wykrycie aktywów (AI albo słownik z kontekstem rynkowym).
 * 3. Ocena każdego aktywa osobno + powody.
 * 4. Zapis do materials (deduplikacja url + aktywo) i dynamiczne aktywo w assets.
 */
export async function analyzeInput(rawInput: string): Promise<AnalyzeResult> {
  const input = rawInput.trim();
  const base: AnalyzeResult = {
    ok: false,
    cached: false,
    input,
    material: null,
    assets: [],
    diagnostics: emptyDiagnostics("no_content"),
  };
  if (!input) {
    return { ...base, error: "empty_input", diagnostics: { ...base.diagnostics, note: "empty_input" } };
  }

  const firstUrl = extractFirstUrl(input);
  let content: FetchedContent;
  let canonicalUrl: string;

  if (firstUrl) {
    const parsed = parseInputUrl(firstUrl);
    canonicalUrl = parsed?.url ?? firstUrl;
    const db = await getDb();
    const existing = await db.select().from(materials).where(eq(materials.url, canonicalUrl)).orderBy(materials.id);
    const cached = await buildCachedResult(input, existing, canonicalUrl);
    if (cached) return cached;

    content = await fetchContent(firstUrl);
    canonicalUrl = content.url;
    if (content.readChars === 0 || !content.text.trim()) {
      return {
        ...base,
        error: "no_content",
        diagnostics: {
          readChars: 0,
          source: content.source,
          transcript: content.transcript,
          reason: "no_content",
          note: content.note ?? "no_content",
        },
      };
    }
  } else {
    content = textContent(input);
    canonicalUrl = content.url;
    const db = await getDb();
    const existing = await db.select().from(materials).where(eq(materials.url, canonicalUrl)).orderBy(materials.id);
    const cached = await buildCachedResult(input, existing, canonicalUrl);
    if (cached) return cached;
  }

  const db = await getDb();
  const existingRows = await db.select().from(materials).where(eq(materials.url, canonicalUrl));
  const existingBySymbol = new Map(existingRows.map((row) => [row.assetSymbol, row]));

  let prepared: PreparedAsset[] = [];
  let aiNote: string | undefined;
  let usedAi = false;

  if (await isAiAvailable()) {
    try {
      const aiAssets = await askAiForAnalysis({
        title: content.title ?? "",
        author: content.author,
        content: content.text,
      });
      prepared = aiAssets.map(fromAiAsset);
      usedAi = true;
    } catch (error) {
      aiNote = error instanceof AiLimitError ? "ai_daily_limit_lexicon_fallback" : `ai_failed_lexicon_fallback:${errorMessage(error).slice(0, 80)}`;
    }
  }

  if (!usedAi) {
    const detected: DetectedAsset[] = detectAssets(content.text, { limit: 8 });
    prepared = detected.map((item) => {
      const inCatalog = CATALOG_BY_SYMBOL.has(item.symbol);
      const definition = DEFINITION_BY_SYMBOL.get(item.symbol);
      return {
        symbol: item.symbol,
        name: inCatalog ? item.name : definition?.name ?? item.name,
        kind: inCatalog ? item.kind : "other",
        market: inCatalog ? item.market : "other",
        yahooSymbol: item.yahooSymbol,
        coingeckoId: item.coingeckoId,
        catalog: inCatalog,
        dynamic: !inCatalog,
        sentiment: null,
        reason: null,
        reasons: [],
        method: "none",
      } satisfies PreparedAsset;
    });
  }

  // Ocena brakujących sentymentów i powodów (słownik + heurystyka).
  const scored: Array<PreparedAsset & { fragment: string }> = [];
  for (const asset of prepared.slice(0, 8)) {
    const definition = DEFINITION_BY_SYMBOL.get(asset.symbol);
    const detectionShape = {
      symbol: asset.symbol,
      name: definition?.name ?? asset.name,
      aliases: definition?.aliases ?? [],
    };
    // Gdy materiał mówi tylko o jednym aktywie, cała treść dotyczy tego aktywa
    // (np. opis filmu o NVDA może nie powtarzać nazwy w każdym zdaniu).
    const singleAsset = prepared.length === 1;
    const fragment = singleAsset ? truncate(content.text, 6000) : relevantFragment(content.text, detectionShape);
    const existing = existingBySymbol.get(asset.symbol);

    let sentiment = asset.sentiment;
    let method = asset.method;
    let reason = asset.reason;
    let reasons = asset.reasons;

    if (sentiment === null || sentiment === undefined) {
      if (existing && existing.sentimentMethod !== "none" && existing.sentiment !== null && (existing.description?.length ?? 0) > 40) {
        // Materiał był już oceniony wcześniej (np. przez inny wpis) — nie wołamy AI drugi raz.
        sentiment = existing.sentiment;
        method = existing.sentimentMethod === "claude" ? "claude" : "lexicon";
      } else {
        const lexicon = scoreWithLexicon(fragment);
        sentiment = lexicon.sentiment;
        method = lexicon.sentiment !== null ? "lexicon" : "none";
      }
    }
    if (sentiment !== null) sentiment = Math.round(clamp(sentiment, -1, 1) * 1000) / 1000;

    if (!reasons || reasons.length === 0) {
      reasons = heuristicReasons(content.text, singleAsset ? undefined : detectionShape, 6);
    }
    if (!reason) {
      reason = oneLineReason(reasons, fragment, detectionShape);
    }
    if (sentiment === null) {
      method = "none";
    }

    scored.push({
      ...asset,
      sentiment,
      reason,
      reasons,
      method,
      fragment,
    });
  }

  if (!scored.length) {
    return {
      ...base,
      ok: false,
      material: materialHeaderFromContent(content, canonicalUrl),
      error: "no_match",
      diagnostics: {
        readChars: content.readChars,
        source: content.source,
        transcript: content.transcript,
        reason: "no_match",
        note: content.note ?? aiNote,
      },
    };
  }

  const newlyCreated: string[] = [];
  const now = new Date();
  const title = content.title ? truncate(content.title, 300) : null;
  const description = content.description ? truncate(content.description, 4000) : content.text ? truncate(content.text, 4000) : null;
  const author = content.author ? truncate(content.author, 160) : null;
  const publishedAt = content.publishedAt && !Number.isNaN(content.publishedAt.getTime()) ? content.publishedAt : null;

  for (const asset of scored) {
    if (asset.dynamic) {
      const created = await ensureDynamicAsset(asset);
      if (created) newlyCreated.push(asset.symbol);
    }

    const existing = existingBySymbol.get(asset.symbol);
    const mergedTitle = title || existing?.title || null;
    const mergedAuthor = author || existing?.author || null;
    const mergedAuthorUrl = content.authorUrl || existing?.authorUrl || null;
    const mergedDescription = description && description.length > (existing?.description?.length ?? 0) ? description : existing?.description ?? description;
    const mergedEngagement = content.engagement ?? existing?.engagement ?? null;
    const mergedPublishedAt = publishedAt ?? existing?.publishedAt ?? null;

    const values = {
      assetSymbol: asset.symbol,
      platform: content.platform,
      url: canonicalUrl,
      title: mergedTitle,
      author: mergedAuthor,
      authorUrl: mergedAuthorUrl,
      description: mergedDescription ? truncate(mergedDescription, 4000) : null,
      sentiment: asset.sentiment,
      sentimentMethod: asset.method,
      reason: asset.reason ? truncate(asset.reason, 220) : null,
      reasons: JSON.stringify(asset.reasons.slice(0, 6)),
      engagement: mergedEngagement,
      publishedAt: mergedPublishedAt,
    };

    await db
      .insert(materials)
      .values({ ...values, createdAt: now })
      .onConflictDoUpdate({
        target: [materials.url, materials.assetSymbol],
        set: {
          platform: values.platform,
          title: values.title,
          author: values.author,
          authorUrl: values.authorUrl,
          description: values.description,
          sentiment: values.sentiment,
          sentimentMethod: values.sentimentMethod,
          reason: values.reason,
          reasons: values.reasons,
          engagement: values.engagement,
          publishedAt: values.publishedAt,
        },
      });

    existingBySymbol.set(asset.symbol, {
      id: existing?.id ?? 0,
      assetSymbol: asset.symbol,
      platform: content.platform,
      url: canonicalUrl,
      title: values.title,
      author: values.author,
      authorUrl: values.authorUrl,
      description: values.description,
      sentiment: values.sentiment,
      sentimentMethod: values.sentimentMethod,
      reason: values.reason,
      reasons: values.reasons,
      engagement: values.engagement,
      publishedAt: values.publishedAt,
      createdAt: existing?.createdAt ?? now,
    });
  }

  // Nowe aktywo dynamiczne: backfill startuje w tle.
  if (newlyCreated.length) {
    void import("./backfill")
      .then((mod) => mod.backfillAssets(newlyCreated))
      .catch(() => undefined);
  }

  const assetsResult: AnalysisAsset[] = scored.map(({ symbol, name, kind, market, sentiment, reason, reasons, method }) => ({
    symbol: titleCaseSymbol(symbol),
    name,
    kind,
    market,
    sentiment,
    reason,
    reasons,
    method,
  }));

  return {
    ok: true,
    cached: false,
    input,
    material: materialHeaderFromContent(content, canonicalUrl),
    assets: assetsResult,
    diagnostics: {
      readChars: content.readChars,
      source: content.source,
      transcript: content.transcript,
      reason: "ok",
      note: content.note ?? aiNote,
    },
  };
}

function materialHeaderFromContent(content: FetchedContent, canonicalUrl: string): AnalyzeResult["material"] {
  return {
    title: content.title,
    author: content.author,
    authorUrl: content.authorUrl,
    platform: content.platform,
    url: canonicalUrl,
    publishedAt: content.publishedAt && !Number.isNaN(content.publishedAt.getTime()) ? content.publishedAt.toISOString() : null,
    engagement: content.engagement,
  };
}
