import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { assets, materials, type AssetRow } from "@/db/schema";
import { DEFINITION_BY_SYMBOL } from "./catalog";
import {
  addDiscoveredMaterial,
  fetchChannelVideos,
  searchBluesky,
  searchGoogleNews,
  searchYouTube,
  webSearch,
  type DiscoveryItem,
  type YouTubeItem,
} from "./discovery";
import { detectAssets } from "./detect";
import { errorMessage, sleep } from "./util";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface RunSummary {
  added: number;
  byPlatform: Record<string, number>;
  errors: string[];
  startedAt: string;
  finishedAt: string;
  durationMs: number;
}

export interface BackfillSummary extends RunSummary {
  symbols: string[];
  scannedSources: string[];
}

export interface ScanSummary extends RunSummary {
  assets: number;
}

export function emptyByPlatform(): Record<string, number> {
  return { youtube: 0, tiktok: 0, instagram: 0, x: 0, bluesky: 0, news: 0, web: 0 };
}

/** Zapytanie zależne od rodzaju aktywa. */
export function assetSearchQuery(asset: Pick<AssetRow, "symbol" | "name" | "kind" | "market">): string {
  const def = DEFINITION_BY_SYMBOL.get(asset.symbol);
  const kind = def?.kind ?? (asset.kind === "other" ? "stock" : asset.kind);
  const name = def?.name ?? asset.name;
  if (kind === "crypto") return `${name} ${asset.symbol} crypto`;
  if (kind === "commodity") return `${name} price forecast`;
  if (kind === "index") return `${name} index market`;
  if (asset.market === "GPW") return `${name} ${asset.symbol} GPW akcje`;
  return `${name} ${asset.symbol} stock`;
}

interface TikWmSearchResponse {
  code?: number;
  data?: {
    videos?: Array<{
      video_id?: string;
      title?: string;
      play_count?: number;
      create_time?: number;
      author?: { unique_id?: string; nickname?: string };
    }>;
  };
}

/** TikTok przez tikwm (wyszukiwanie). Gdy tikwm jest zablokowany, zwraca pustą listę. */
async function searchTikTokTikWm(query: string, limit = 12): Promise<DiscoveryItem[]> {
  try {
    const response = await fetch(
      `https://www.tikwm.com/api/feed/search?keywords=${encodeURIComponent(query)}&count=${Math.min(30, limit)}&cursor=0`,
      {
        headers: { "user-agent": UA, accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
      },
    );
    if (!response.ok) return [];
    const data = (await response.json()) as TikWmSearchResponse;
    if (data.code !== 0 || !data.data?.videos?.length) return [];
    return data.data.videos
      .filter((v) => v.video_id && v.title)
      .map((v) => {
        const handle = v.author?.unique_id;
        return {
          platform: "tiktok" as const,
          url: handle ? `https://www.tiktok.com/@${handle}/video/${v.video_id}` : `https://www.tiktok.com/video/${v.video_id}`,
          title: (v.title ?? "").slice(0, 300),
          author: v.author?.nickname ?? v.author?.unique_id ?? null,
          authorUrl: handle ? `https://www.tiktok.com/@${handle}` : null,
          description: null,
          publishedAt: v.create_time ? new Date(v.create_time * 1000) : null,
          engagement: typeof v.play_count === "number" ? v.play_count : null,
        };
      });
  } catch {
    return [];
  }
}

async function addItem(
  summary: RunSummary,
  symbol: string,
  item: DiscoveryItem,
  options: { requireMention?: boolean; assetName?: string | null } = {},
): Promise<void> {
  const added = await addDiscoveredMaterial(symbol, item, { ...options, createMissingAsset: false });
  if (added) {
    summary.added++;
    summary.byPlatform[item.platform] = (summary.byPlatform[item.platform] ?? 0) + 1;
  }
}

async function addYouTubeItems(
  summary: RunSummary,
  symbol: string,
  assetName: string,
  items: YouTubeItem[],
): Promise<void> {
  for (const item of items) {
    await addItem(summary, symbol, item, { requireMention: true, assetName });
  }
}

async function topChannelsForAsset(symbol: string): Promise<Array<{ author: string; authorUrl: string }>> {
  const db = await getDb();
  const rows = await db
    .select({
      author: materials.author,
      authorUrl: sql<string | null>`max(${materials.authorUrl})`,
      cnt: sql<number>`count(*)::int`,
    })
    .from(materials)
    .where(and(eq(materials.assetSymbol, symbol), eq(materials.platform, "youtube"), isNotNull(materials.author), isNotNull(materials.authorUrl)))
    .groupBy(materials.author)
    .orderBy(desc(sql`count(*)`))
    .limit(5);
  return rows
    .filter((r): r is { author: string; authorUrl: string; cnt: number } => Boolean(r.author && r.authorUrl))
    .map((r) => ({ author: r.author, authorUrl: r.authorUrl }));
}

async function backfillOneAsset(
  asset: AssetRow,
  summary: RunSummary,
  channelCache: Map<string, YouTubeItem[]>,
): Promise<void> {
  const query = assetSearchQuery(asset);
  const name = DEFINITION_BY_SYMBOL.get(asset.symbol)?.name ?? asset.name;

  // 1. YouTube: wyszukiwanie z filtrem "ten rok".
  try {
    const videos = await searchYouTube(query, { limit: 20, thisYear: true });
    await addYouTubeItems(summary, asset.symbol, name, videos);
  } catch (error) {
    summary.errors.push(`youtube:${asset.symbol}:${errorMessage(error).slice(0, 80)}`);
  }

  // 2. Kanały znanych twórców: 30 ostatnich filmów, dopasowanie do aktywów.
  try {
    const channels = await topChannelsForAsset(asset.symbol);
    for (const channel of channels) {
      let videos = channelCache.get(channel.authorUrl);
      if (!videos) {
        videos = await fetchChannelVideos(channel.authorUrl, channel, 30);
        channelCache.set(channel.authorUrl, videos);
      }
      for (const video of videos) {
        const text = `${video.title}\n${video.description ?? ""}`;
        const detected = detectAssets(text, { limit: 8 });
        if (!detected.length) continue;
        for (const det of detected) {
          if (det.symbol !== asset.symbol) {
            // Nie twórz przypadkowych aktywów dynamicznych z kanałów — tylko istniejące.
            const exists = await assetExistsCached(det.symbol);
            if (!exists) continue;
          }
          await addItem(summary, det.symbol, video, { requireMention: true, assetName: det.name });
        }
      }
    }
  } catch (error) {
    summary.errors.push(`channels:${asset.symbol}:${errorMessage(error).slice(0, 80)}`);
  }

  // 3. TikTok przez tikwm (zapasowo wyszukiwanie w sieci).
  try {
    const tikTok = await searchTikTokTikWm(query, 12);
    for (const item of tikTok) await addItem(summary, asset.symbol, item, { requireMention: true, assetName: name });
    if (!tikTok.length) {
      const found = await webSearch(`site:tiktok.com ${name} ${asset.symbol}`, 5);
      for (const item of found.items) {
        if (item.platform === "tiktok") await addItem(summary, asset.symbol, item, { requireMention: true, assetName: name });
      }
    }
  } catch (error) {
    summary.errors.push(`tiktok:${asset.symbol}:${errorMessage(error).slice(0, 80)}`);
  }

  // 4. Bluesky.
  try {
    const posts = await searchBluesky(`${name} ${asset.symbol}`, 25);
    for (const item of posts) await addItem(summary, asset.symbol, item, { requireMention: true, assetName: name });
  } catch (error) {
    summary.errors.push(`bluesky:${asset.symbol}:${errorMessage(error).slice(0, 80)}`);
  }

  // 5. RSS (Google News).
  try {
    const news = await searchGoogleNews(query, 12);
    for (const item of news) await addItem(summary, asset.symbol, item, { requireMention: true, assetName: name });
  } catch (error) {
    summary.errors.push(`rss:${asset.symbol}:${errorMessage(error).slice(0, 80)}`);
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __tradeInfoAssetExists: Map<string, boolean> | undefined;
}

async function assetExistsCached(symbol: string): Promise<boolean> {
  if (!globalThis.__tradeInfoAssetExists) globalThis.__tradeInfoAssetExists = new Map();
  const cache = globalThis.__tradeInfoAssetExists;
  if (cache.has(symbol)) return cache.get(symbol)!;
  const db = await getDb();
  const rows = await db.select({ symbol: assets.symbol }).from(assets).where(eq(assets.symbol, symbol)).limit(1);
  const exists = rows.length > 0;
  cache.set(symbol, exists);
  return exists;
}

/**
 * Głębokie pobieranie historyczne (POST /api/backfill?symbols=NVDA,CDR).
 * Bez parametru symbols przetwarza wszystkie aktywa.
 */
export async function backfillAssets(symbols?: string[]): Promise<BackfillSummary> {
  const startedAt = new Date();
  const summary: BackfillSummary = {
    symbols: [],
    scannedSources: ["youtube-search-this-year", "youtube-channels", "tiktok-tikwm", "bluesky", "google-news-rss"],
    added: 0,
    byPlatform: emptyByPlatform(),
    errors: [],
    startedAt: startedAt.toISOString(),
    finishedAt: startedAt.toISOString(),
    durationMs: 0,
  };

  const db = await getDb();
  const allAssets = await db.select().from(assets);
  const wanted = symbols?.length ? new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)) : null;
  const targets = wanted ? allAssets.filter((a) => wanted.has(a.symbol)) : allAssets;
  summary.symbols = targets.map((a) => a.symbol);
  if (!targets.length) {
    summary.finishedAt = new Date().toISOString();
    return summary;
  }

  // Ograniczamy równoległość, żeby nie dobijać YouTube/Google.
  const channelCache = new Map<string, YouTubeItem[]>();
  let cursor = 0;
  const workers = Array.from({ length: Math.min(2, targets.length) }, async () => {
    while (cursor < targets.length) {
      const index = cursor++;
      await backfillOneAsset(targets[index], summary, channelCache);
      await sleep(250);
    }
  });
  await Promise.all(workers);

  const finishedAt = new Date();
  summary.finishedAt = finishedAt.toISOString();
  summary.durationMs = finishedAt.getTime() - startedAt.getTime();
  return summary;
}
