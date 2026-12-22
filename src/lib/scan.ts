import { desc, eq, isNotNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { assets, materials, settings } from "@/db/schema";
import { DEFINITION_BY_SYMBOL } from "./catalog";
import {
  addDiscoveredMaterial,
  fetchChannelVideos,
  searchBluesky,
  searchGoogleNews,
  webSearch,
  type DiscoveryItem,
  type YouTubeItem,
} from "./discovery";
import { detectAssets } from "./detect";
import { assetSearchQuery, emptyByPlatform, type RunSummary, type ScanSummary } from "./backfill";
import { errorMessage, sleep } from "./util";

declare global {
  // eslint-disable-next-line no-var
  var __tradeInfoActiveAssets: Map<string, boolean> | undefined;
}

async function loadActiveSymbols(): Promise<Set<string>> {
  if (!globalThis.__tradeInfoActiveAssets) {
    const db = await getDb();
    const rows = await db.select({ symbol: assets.symbol }).from(assets);
    globalThis.__tradeInfoActiveAssets = new Map(rows.map((r) => [r.symbol, true]));
  }
  return new Set(globalThis.__tradeInfoActiveAssets.keys());
}

async function addItem(summary: RunSummary, symbol: string, item: DiscoveryItem, assetName: string): Promise<void> {
  const added = await addDiscoveredMaterial(symbol, item, { requireMention: true, createMissingAsset: false, assetName });
  if (added) {
    summary.added++;
    summary.byPlatform[item.platform] = (summary.byPlatform[item.platform] ?? 0) + 1;
  }
}

async function scanOneAsset(asset: (typeof assets.$inferSelect), summary: ScanSummary, active: Set<string>): Promise<void> {
  const def = DEFINITION_BY_SYMBOL.get(asset.symbol);
  const name = def?.name ?? asset.name;
  const query = assetSearchQuery(asset);

  // Bluesky (publiczne API).
  try {
    const posts = await searchBluesky(`${name} ${asset.symbol}`, 20);
    for (const item of posts) await addItem(summary, asset.symbol, item, name);
  } catch (error) {
    summary.errors.push(`bluesky:${asset.symbol}:${errorMessage(error).slice(0, 70)}`);
  }

  // Wiadomości (Google News RSS).
  try {
    const news = await searchGoogleNews(query, 10);
    for (const item of news) await addItem(summary, asset.symbol, item, name);
  } catch (error) {
    summary.errors.push(`rss:${asset.symbol}:${errorMessage(error).slice(0, 70)}`);
  }

  // YouTube, TikTok, Instagram, X: DDG (zapasowo Bing, gdy DDG zablokuje IP).
  const searches: Array<{ label: string; query: string; platforms: string[]; limit: number }> = [
    { label: "youtube", query: `site:youtube.com/watch ${name} ${asset.symbol}`, platforms: ["youtube"], limit: 6 },
    { label: "tiktok", query: `site:tiktok.com ${name} ${asset.symbol}`, platforms: ["tiktok"], limit: 5 },
    { label: "instagram", query: `site:instagram.com ${name} ${asset.symbol}`, platforms: ["instagram"], limit: 4 },
    { label: "x", query: `(site:x.com OR site:twitter.com) ${name} ${asset.symbol}`, platforms: ["x"], limit: 4 },
  ];

  for (const search of searches) {
    try {
      const found = await webSearch(search.query, search.limit);
      for (const item of found.items) {
        if (!search.platforms.includes(item.platform)) continue;
        if (item.platform !== "youtube" && !active.has(asset.symbol)) continue;
        await addItem(summary, asset.symbol, item, name);
      }
    } catch (error) {
      summary.errors.push(`${search.label}:${asset.symbol}:${errorMessage(error).slice(0, 70)}`);
    }
  }
}

/** Skan wszystkich aktywów: Bluesky, RSS, DDG (YouTube/TikTok/Instagram/X). */
export async function scanAllAssets(options: { symbols?: string[] } = {}): Promise<ScanSummary> {
  const startedAt = new Date();
  const summary: ScanSummary = {
    assets: 0,
    added: 0,
    byPlatform: emptyByPlatform(),
    errors: [],
    startedAt: startedAt.toISOString(),
    finishedAt: startedAt.toISOString(),
    durationMs: 0,
  };
  const db = await getDb();
  const all = await db.select().from(assets);
  const wanted = options.symbols?.length ? new Set(options.symbols.map((s) => s.toUpperCase())) : null;
  const targets = wanted ? all.filter((a) => wanted.has(a.symbol)) : all;
  const active = await loadActiveSymbols();
  for (const a of all) active.add(a.symbol);
  summary.assets = targets.length;

  let cursor = 0;
  const workers = Array.from({ length: Math.min(3, targets.length) }, async () => {
    while (cursor < targets.length) {
      const index = cursor++;
      const asset = targets[index];
      try {
        await scanOneAsset(asset, summary, active);
        await db.update(assets).set({ lastScanAt: new Date() }).where(eq(assets.symbol, asset.symbol));
      } catch (error) {
        summary.errors.push(`asset:${asset.symbol}:${errorMessage(error).slice(0, 80)}`);
      }
      await sleep(150);
    }
  });
  await Promise.all(workers);

  const finishedAt = new Date();
  summary.finishedAt = finishedAt.toISOString();
  summary.durationMs = finishedAt.getTime() - startedAt.getTime();

  // Limit błędów w odpowiedzi (żeby nie rozdąć JSON-a).
  summary.errors = summary.errors.slice(0, 25);

  await db
    .insert(settings)
    .values({ key: "last_scan_at", value: finishedAt.toISOString(), updatedAt: finishedAt })
    .onConflictDoUpdate({ target: settings.key, set: { value: finishedAt.toISOString(), updatedAt: finishedAt } });
  return summary;
}

export interface ChannelRefreshSummary extends RunSummary {
  creators: number;
  videos: number;
}

/**
 * Odświeżenie kanałów 40 najbardziej aktywnych twórców YouTube.
 * Najnowsze filmy są dopasowywane do istniejących aktywów.
 */
export async function refreshKnownChannels(limitCreators = 40): Promise<ChannelRefreshSummary> {
  const startedAt = new Date();
  const summary: ChannelRefreshSummary = {
    creators: 0,
    videos: 0,
    added: 0,
    byPlatform: emptyByPlatform(),
    errors: [],
    startedAt: startedAt.toISOString(),
    finishedAt: startedAt.toISOString(),
    durationMs: 0,
  };
  const db = await getDb();
  const creators = await db
    .select({
      author: materials.author,
      authorUrl: sql<string | null>`max(${materials.authorUrl})`,
      cnt: sql<number>`count(*)::int`,
    })
    .from(materials)
    .where(sql`${materials.platform} = 'youtube' AND ${materials.author} IS NOT NULL AND ${materials.authorUrl} IS NOT NULL`)
    .groupBy(materials.author)
    .orderBy(desc(sql`count(*)`))
    .limit(limitCreators);

  const active = new Set<string>();
  for (const a of await db.select({ symbol: assets.symbol }).from(assets)) active.add(a.symbol);

  for (const creator of creators) {
    if (!creator.author || !creator.authorUrl) continue;
    summary.creators++;
    try {
      const videos = await fetchChannelVideos(creator.authorUrl, { author: creator.author, authorUrl: creator.authorUrl }, 30);
      summary.videos += videos.length;
      for (const video of videos) {
        const detected = detectAssets(`${video.title}\n${video.description ?? ""}`, { limit: 8 });
        for (const det of detected) {
          if (!active.has(det.symbol)) continue; // tylko istniejące aktywa
          const added = await addDiscoveredMaterial(det.symbol, video, {
            requireMention: true,
            assetName: det.name,
            createMissingAsset: false,
          });
          if (added) {
            summary.added++;
            summary.byPlatform.youtube = (summary.byPlatform.youtube ?? 0) + 1;
          }
        }
      }
    } catch (error) {
      summary.errors.push(`channel:${creator.author}:${errorMessage(error).slice(0, 70)}`);
    }
    await sleep(200);
  }

  const finishedAt = new Date();
  summary.finishedAt = finishedAt.toISOString();
  summary.durationMs = finishedAt.getTime() - startedAt.getTime();
  summary.errors = summary.errors.slice(0, 20);

  await db
    .insert(settings)
    .values({ key: "last_channel_refresh_at", value: finishedAt.toISOString(), updatedAt: finishedAt })
    .onConflictDoUpdate({ target: settings.key, set: { value: finishedAt.toISOString(), updatedAt: finishedAt } });
  return summary;
}
