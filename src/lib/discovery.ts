import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { assets, materials } from "@/db/schema";
import { ALL_DEFINITIONS, DEFINITION_BY_SYMBOL } from "./catalog";
import { extractJsonAfterMarker, parseInputUrl, platformFromUrl } from "./content";
import { detectAssets } from "./detect";
import { heuristicReasons, oneLineReason, relevantFragment, scoreWithLexicon } from "./sentiment";
import type { Platform } from "./types";
import { parseCompactNumber, parsePublishedDate, stripHtml, truncate } from "./util";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface DiscoveryItem {
  platform: Platform;
  url: string;
  title?: string | null;
  author?: string | null;
  authorUrl?: string | null;
  description?: string | null;
  publishedAt?: Date | null;
  engagement?: number | null;
}

export interface YouTubeItem extends DiscoveryItem {
  platform: "youtube";
  videoId: string;
  url: string;
  title: string;
}

async function fetchText(
  url: string,
  timeoutMs = 12_000,
  headers: Record<string, string> = {},
): Promise<{ ok: boolean; status: number; text: string; finalUrl: string }> {
  try {
    const response = await fetch(url, {
      headers: {
        "user-agent": UA,
        "accept-language": "en-US,en;q=0.9,pl;q=0.8",
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/json,text/plain;q=0.8,*/*;q=0.7",
        ...headers,
      },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "follow",
      cache: "no-store",
    });
    const text = await response.text();
    return { ok: response.ok, status: response.status, text, finalUrl: response.url || url };
  } catch {
    return { ok: false, status: 0, text: "", finalUrl: url };
  }
}

async function fetchJson<T>(url: string, timeoutMs = 12_000): Promise<T | null> {
  const result = await fetchText(url, timeoutMs, { accept: "application/json,text/plain,*/*" });
  if (!result.ok) return null;
  try {
    return JSON.parse(result.text) as T;
  } catch {
    return null;
  }
}

function normalizeUrl(raw: string): string {
  return parseInputUrl(raw)?.url ?? raw.trim();
}

/** Czy tekst wymienia dany symbol/nazwę (także ticker bez słownika, np. GME). */
export function mentionsSymbol(text: string, symbol: string, name?: string | null): boolean {
  if (!text) return false;
  const upper = symbol.toUpperCase();
  const escaped = upper.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tickerRegex = new RegExp(`(?<![A-Za-z0-9])(?:\\$|#)?${escaped}(?![A-Za-z0-9])`);
  if (tickerRegex.test(text)) return true;
  if (name && name.length >= 3) {
    const nameEscaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    if (new RegExp(`(?<![\\p{L}\\p{N}])${nameEscaped}(?![\\p{L}\\p{N}])`, "iu").test(text)) return true;
  }
  const definition = DEFINITION_BY_SYMBOL.get(upper);
  if (definition) {
    const hits = detectAssets(text);
    if (hits.some((h) => h.symbol === upper)) return true;
  }
  return false;
}

/**
 * Dodaje znaleziony materiał do bazy. Deduplikacja: (url, asset_symbol).
 * Zwraca true tylko wtedy, gdy wiersz naprawdę powstał.
 */
export async function addDiscoveredMaterial(
  symbol: string,
  item: DiscoveryItem,
  options: { requireMention?: boolean; createMissingAsset?: boolean; assetName?: string | null } = {},
): Promise<boolean> {
  const upper = symbol.toUpperCase();
  const url = normalizeUrl(item.url);
  if (!url || !/^https?:\/\//i.test(url)) return false;
  const title = item.title ? truncate(stripHtml(item.title), 300) : null;
  const description = item.description ? truncate(stripHtml(item.description), 4000) : null;
  if (!title && !description) return false;

  if (options.requireMention) {
    const text = `${title ?? ""}\n${description ?? ""}`;
    if (!mentionsSymbol(text, upper, options.assetName)) return false;
  }

  const db = await getDb();
  let assetName = options.assetName ?? null;
  const existingAsset = await db.select({ symbol: assets.symbol, name: assets.name }).from(assets).where(eq(assets.symbol, upper)).limit(1);
  if (existingAsset.length) {
    assetName = assetName ?? existingAsset[0].name;
  } else {
    if (!options.createMissingAsset) return false;
    const def = DEFINITION_BY_SYMBOL.get(upper);
    // Aktywa spoza katalogu 47 powstają dynamicznie z kind = "other".
    await db
      .insert(assets)
      .values({
        symbol: upper,
        name: assetName || def?.name || upper,
        kind: "other",
        market: "other",
        yahooSymbol: def?.yahooSymbol ?? null,
        coingeckoId: def?.coingeckoId ?? null,
      })
      .onConflictDoNothing();
    assetName = assetName ?? def?.name ?? upper;
  }

  const definition = DEFINITION_BY_SYMBOL.get(upper);
  const shape = {
    symbol: upper,
    name: definition?.name ?? assetName ?? upper,
    aliases: definition?.aliases ?? [],
  };
  const fullText = [title ?? "", description ?? ""].filter(Boolean).join("\n");
  // Materiał dotyczy tylko jednego aktywa? Wtedy oceniamy całą treść, bo kolejne
  // zdania opisujące wyniki mogą nie powtarzać nazwy spółki.
  const detectedInText = detectAssets(fullText, { limit: 4 });
  const singleAsset = detectedInText.length === 0 || (detectedInText.length === 1 && detectedInText[0].symbol.toUpperCase() === upper);
  const fragment = singleAsset ? truncate(fullText, 6000) : relevantFragment(fullText, shape);
  const lexicon = scoreWithLexicon(fragment);
  const reasons = heuristicReasons(fullText, singleAsset ? undefined : shape, 6);
  const reason = oneLineReason(reasons, fragment, shape);
  const publishedAt =
    item.publishedAt && !Number.isNaN(item.publishedAt.getTime()) ? item.publishedAt : parsePublishedDate(item.publishedAt as unknown as string | null);

  try {
    const inserted = await db
      .insert(materials)
      .values({
        assetSymbol: upper,
        platform: item.platform,
        url,
        title,
        author: item.author ? truncate(item.author, 160) : null,
        authorUrl: item.authorUrl ?? null,
        description,
        sentiment: lexicon.sentiment,
        sentimentMethod: lexicon.sentiment !== null ? "lexicon" : "none",
        reason: reason ? truncate(reason, 220) : null,
        reasons: JSON.stringify(reasons.slice(0, 6)),
        engagement: item.engagement ?? null,
        publishedAt: publishedAt ?? null,
      })
      .onConflictDoNothing({ target: [materials.url, materials.assetSymbol] })
      .returning({ id: materials.id });
    return inserted.length > 0;
  } catch {
    return false;
  }
}

// ── Google News RSS ────────────────────────────────────────────────────────

function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function xmlTag(block: string, tag: string): string | null {
  const match = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? decodeXml(match[1]).trim() : null;
}

export function parseRss(xml: string, limit = 15): DiscoveryItem[] {
  const items: DiscoveryItem[] = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? [];
  for (const block of blocks.slice(0, limit)) {
    const title = xmlTag(block, "title");
    const link = xmlTag(block, "link");
    if (!link || !title) continue;
    const pubDate = xmlTag(block, "pubDate");
    const descriptionRaw = xmlTag(block, "description");
    const source = xmlTag(block, "source");
    items.push({
      platform: "news",
      url: link,
      title,
      author: source ?? null,
      authorUrl: null,
      description: descriptionRaw ? stripHtml(descriptionRaw) : null,
      publishedAt: parsePublishedDate(pubDate),
      engagement: null,
    });
  }
  return items;
}

export async function searchGoogleNews(query: string, limit = 12): Promise<DiscoveryItem[]> {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
  const result = await fetchText(url, 12_000);
  if (!result.ok) return [];
  return parseRss(result.text, limit);
}

// ── Bluesky ────────────────────────────────────────────────────────────────

interface BskySearchResponse {
  posts?: Array<{
    uri?: string;
    author?: { handle?: string; displayName?: string };
    record?: { text?: string; createdAt?: string };
    likeCount?: number;
    repostCount?: number;
    replyCount?: number;
    quoteCount?: number;
  }>;
}

export async function searchBluesky(query: string, limit = 25): Promise<DiscoveryItem[]> {
  const url = `https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(query)}&limit=${Math.min(100, Math.max(1, limit))}&sort=latest`;
  const data = await fetchJson<BskySearchResponse>(url, 12_000);
  const items: DiscoveryItem[] = [];
  for (const post of data?.posts ?? []) {
    const uri = post.uri ?? "";
    const match = uri.match(/^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/]+)$/);
    const text = post.record?.text?.trim();
    if (!match || !text) continue;
    const handle = post.author?.handle ?? match[1];
    const title = truncate(text.split(/\n+/)[0] || text, 140);
    items.push({
      platform: "bluesky",
      url: `https://bsky.app/profile/${handle}/post/${match[2]}`,
      title,
      author: post.author?.displayName?.trim() || `@${handle}`,
      authorUrl: `https://bsky.app/profile/${handle}`,
      description: truncate(text, 1200),
      publishedAt: parsePublishedDate(post.record?.createdAt ?? null),
      engagement: (post.likeCount ?? 0) + (post.repostCount ?? 0) + (post.replyCount ?? 0) + (post.quoteCount ?? 0),
    });
  }
  return items;
}

// ── Wyszukiwanie w sieci (DDG, zapasowo Bing) ───────────────────────────────

function decodeDuckDuckGoUrl(href: string): string | null {
  try {
    const normalized = href.startsWith("//") ? `https:${href}` : href;
    const parsed = new URL(normalized, "https://duckduckgo.com");
    const uddg = parsed.searchParams.get("uddg");
    if (uddg) return decodeURIComponent(uddg);
    if (parsed.hostname.endsWith("duckduckgo.com")) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function parseDuckDuckGoHtml(html: string, limit = 10): DiscoveryItem[] {
  const items: DiscoveryItem[] = [];
  const seen = new Set<string>();
  const linkRegex = /<a[^>]+(?:class=["'][^"']*result__a[^"']*["'][^>]*href=["']([^"']+)["']|href=["']([^"']+)["'][^>]*class=["'][^"']*result__a[^"']*["'])[^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(linkRegex)) {
    const href = match[1] ?? match[2];
    const url = decodeDuckDuckGoUrl(href);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const start = match.index ?? 0;
    const windowHtml = html.slice(start, start + 1600);
    const snippetMatch = windowHtml.match(/class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|td|span)>/i);
    const title = stripHtml(match[3]);
    if (!title) continue;
    items.push({
      platform: platformFromUrl(url),
      url,
      title: truncate(title, 300),
      author: null,
      authorUrl: null,
      description: snippetMatch ? truncate(stripHtml(snippetMatch[1]), 600) : null,
      publishedAt: null,
      engagement: null,
    });
    if (items.length >= limit) break;
  }
  return items;
}

/** DDG bywa blokowane na adresach IP centrów danych (202 + captcha). Wtedy zwraca pustą listę. */
export async function searchDuckDuckGo(query: string, limit = 8): Promise<DiscoveryItem[]> {
  for (const url of [
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
    `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`,
  ]) {
    const result = await fetchText(url, 12_000);
    if (!result.ok || /anomaly|challenge-form|captcha/i.test(result.text.slice(0, 3000))) continue;
    const parsed = parseDuckDuckGoHtml(result.text, limit);
    if (parsed.length) return parsed;
  }
  return [];
}

function decodeBingRedirect(href: string): string | null {
  try {
    const url = new URL(href.startsWith("//") ? `https:${href}` : href, "https://www.bing.com");
    if (!url.hostname.endsWith("bing.com")) return url.toString();
    const encoded = url.searchParams.get("u");
    if (encoded?.startsWith("a1")) {
      const base64 = encoded.slice(2).replace(/-/g, "+").replace(/_/g, "/");
      const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
      const decoded = Buffer.from(padded, "base64").toString("utf8");
      if (/^https?:\/\//i.test(decoded)) return decoded;
    }
    return null;
  } catch {
    return null;
  }
}

export function parseBingHtml(html: string, limit = 10): DiscoveryItem[] {
  const items: DiscoveryItem[] = [];
  const seen = new Set<string>();
  const blocks = html.split(/<li[^>]+class=["'][^"']*b_algo[^"']*["'][^>]*>/i).slice(1);
  for (const block of blocks) {
    const linkMatch = block.match(/<h2[^>]*>[\s\S]*?<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) continue;
    const url = decodeBingRedirect(linkMatch[1]);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const title = stripHtml(linkMatch[2]);
    if (!title) continue;
    const snippet = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1];
    items.push({
      platform: platformFromUrl(url),
      url,
      title: truncate(title, 300),
      author: null,
      authorUrl: null,
      description: snippet ? truncate(stripHtml(snippet), 600) : null,
      publishedAt: null,
      engagement: null,
    });
    if (items.length >= limit) break;
  }
  return items;
}

/** Najpierw DDG (zgodnie ze specyfikacją), potem Bing, gdy DDG zablokuje adres IP. */
export async function webSearch(query: string, limit = 8): Promise<{ items: DiscoveryItem[]; provider: "ddg" | "bing" | "none" }> {
  const ddg = await searchDuckDuckGo(query, limit);
  if (ddg.length) return { items: ddg, provider: "ddg" };
  const bingPage = await fetchText(`https://www.bing.com/search?q=${encodeURIComponent(query)}&count=${Math.min(20, limit + 4)}`, 12_000, {
    "accept-language": "en-US,en;q=0.9",
  });
  if (bingPage.ok) {
    const bing = parseBingHtml(bingPage.text, limit);
    if (bing.length) return { items: bing, provider: "bing" };
  }
  return { items: [], provider: "none" };
}

// ── YouTube: wyszukiwanie i kanały ──────────────────────────────────────────

function textFromRuns(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const obj = value as Record<string, unknown>;
  if (typeof obj.simpleText === "string") return obj.simpleText;
  if (typeof obj.content === "string") return obj.content;
  if (Array.isArray(obj.runs)) {
    return obj.runs
      .map((run) => (run && typeof run === "object" && typeof (run as { text?: unknown }).text === "string" ? ((run as { text: string }).text) : ""))
      .join("");
  }
  return "";
}

function channelUrlFromOwner(owner: unknown): string | null {
  if (!owner || typeof owner !== "object") return null;
  const runs = (owner as { runs?: Array<Record<string, unknown>> }).runs ?? [];
  for (const run of runs) {
    const endpoint = run.navigationEndpoint as { browseEndpoint?: { canonicalBaseUrl?: string; browseId?: string } } | undefined;
    const canonical = endpoint?.browseEndpoint?.canonicalBaseUrl;
    if (canonical) return canonical.startsWith("http") ? canonical : `https://www.youtube.com${canonical}`;
    const browseId = endpoint?.browseEndpoint?.browseId;
    if (browseId?.startsWith("UC")) return `https://www.youtube.com/channel/${browseId}`;
  }
  return null;
}

interface RawYouTubeNode {
  [key: string]: unknown;
}

function parseVideoRenderer(node: RawYouTubeNode, fallback?: { author?: string | null; authorUrl?: string | null }): YouTubeItem | null {
  const videoId = typeof node.videoId === "string" ? node.videoId : null;
  if (!videoId || !/^[A-Za-z0-9_-]{6,}$/.test(videoId)) return null;
  const title = textFromRuns(node.title);
  if (!title) return null;
  const ownerRuns = (node.ownerText as { runs?: Array<{ text?: string }> } | undefined)?.runs ?? [];
  const author = ownerRuns.map((r) => r.text ?? "").join("") || fallback?.author || null;
  const authorUrl = channelUrlFromOwner(node.ownerText) ?? (fallback?.authorUrl || null);
  const publishedRaw = textFromRuns(node.publishedTimeText);
  const viewRaw = textFromRuns(node.viewCountText);
  const snippetRuns = (node.detailedMetadataSnippets as Array<{ snippetText?: { runs?: Array<{ text?: string }> } }> | undefined)?.[0]?.snippetText?.runs;
  const description =
    (snippetRuns ? snippetRuns.map((r) => r.text ?? "").join("") : "") ||
    textFromRuns(node.descriptionSnippet) ||
    null;
  return {
    platform: "youtube",
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    title: truncate(title, 300),
    author: author ? truncate(author, 160) : null,
    authorUrl,
    description: description ? truncate(description, 600) : null,
    publishedAt: parsePublishedDate(publishedRaw || null),
    engagement: viewRaw ? parseCompactNumber(viewRaw) : null,
  };
}

function parseLockupViewModel(node: RawYouTubeNode, fallback?: { author?: string | null; authorUrl?: string | null }): YouTubeItem | null {
  const contentId = typeof node.contentId === "string" ? node.contentId : null;
  if (!contentId || !/^[A-Za-z0-9_-]{6,}$/.test(contentId)) return null;
  const contentType = typeof node.contentType === "string" ? node.contentType : "";
  if (contentType && !/VIDEO/i.test(contentType)) return null;
  const metadata = (node.metadata as RawYouTubeNode | undefined)?.lockupMetadataViewModel as RawYouTubeNode | undefined;
  if (!metadata) return null;
  const title = textFromRuns(metadata.title) || (typeof (metadata.title as { content?: string } | undefined)?.content === "string" ? (metadata.title as { content: string }).content : "");
  if (!title) return null;

  const contentMeta = (metadata.metadata as RawYouTubeNode | undefined)?.contentMetadataViewModel as RawYouTubeNode | undefined;
  const rows = (contentMeta?.metadataRows as Array<{ metadataParts?: Array<{ text?: unknown; accessibilityLabel?: string }> }> | undefined) ?? [];
  const parts = rows.flatMap((row) => row.metadataParts ?? []);
  let views: number | null = null;
  let publishedAt: Date | null = null;
  for (const part of parts) {
    const label = part.accessibilityLabel ?? "";
    const text = textFromRuns(part.text);
    if (views === null && /views?|wyświetl/i.test(label)) views = parseCompactNumber(label || text);
    if (!publishedAt && /ago|temu|streamed|premiered|\d{4}/i.test(text)) publishedAt = parsePublishedDate(text);
    if (views === null && /^\d[\d.,\s]*[KMB]?$/i.test(text.trim()) && !/ago/i.test(label)) views = parseCompactNumber(text);
  }
  return {
    platform: "youtube",
    videoId: contentId,
    url: `https://www.youtube.com/watch?v=${contentId}`,
    title: truncate(title, 300),
    author: fallback?.author ? truncate(fallback.author, 160) : null,
    authorUrl: fallback?.authorUrl ?? null,
    description: null,
    publishedAt,
    engagement: views,
  };
}

function collectYouTubeItems(
  root: unknown,
  options: { limit: number; fallback?: { author?: string | null; authorUrl?: string | null }; lockups?: boolean },
): YouTubeItem[] {
  const items: YouTubeItem[] = [];
  const seen = new Set<string>();
  const stack: unknown[] = [root];
  let visited = 0;
  while (stack.length && items.length < options.limit && visited < 80_000) {
    const node = stack.pop();
    visited++;
    if (!node || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    const obj = node as RawYouTubeNode;
    if (obj.videoRenderer && typeof obj.videoRenderer === "object") {
      const parsed = parseVideoRenderer(obj.videoRenderer as RawYouTubeNode, options.fallback);
      if (parsed && !seen.has(parsed.videoId)) {
        seen.add(parsed.videoId);
        items.push(parsed);
      }
    }
    if (options.lockups && obj.lockupViewModel && typeof obj.lockupViewModel === "object") {
      const parsed = parseLockupViewModel(obj.lockupViewModel as RawYouTubeNode, options.fallback);
      if (parsed && !seen.has(parsed.videoId)) {
        seen.add(parsed.videoId);
        items.push(parsed);
      }
    }
    const values = Object.values(obj);
    for (let i = values.length - 1; i >= 0; i--) {
      const value = values[i];
      if (value && typeof value === "object") stack.push(value);
    }
  }
  // Stabilna kolejność: najpierw to, co wyżej w drzewie (zwykle najnowsze).
  return items;
}

/** Wyszukiwanie YouTube. thisYear = filtr "ten rok" (sp=EgQIBRAB). */
export async function searchYouTube(query: string, options: { limit?: number; thisYear?: boolean } = {}): Promise<YouTubeItem[]> {
  const limit = options.limit ?? 20;
  const sp = options.thisYear === false ? "" : "&sp=EgQIBRAB";
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}${sp}`;
  const page = await fetchText(url, 15_000, { "accept-language": "en-US,en;q=0.9" });
  if (!page.ok) return [];
  const data = extractJsonAfterMarker(page.text, "ytInitialData");
  if (!data) return [];
  return collectYouTubeItems(data, { limit, lockups: false });
}

/** 30 ostatnich filmów kanału (YouTube używa teraz lockupViewModel). */
export async function fetchChannelVideos(
  channelUrl: string,
  fallback?: { author?: string | null; authorUrl?: string | null },
  limit = 30,
): Promise<YouTubeItem[]> {
  let url = channelUrl.trim();
  if (!/^https?:\/\//i.test(url)) url = `https://www.youtube.com${url.startsWith("/") ? "" : "/"}${url}`;
  const parsed = parseInputUrl(url);
  const base = parsed?.url && !parsed.url.includes("watch?v=") ? parsed.url : url;
  const target = /\/videos\/?$/.test(base) ? base : `${base.replace(/\/+$/, "")}/videos`;
  const page = await fetchText(target, 15_000, { "accept-language": "en-US,en;q=0.9" });
  if (!page.ok) return [];
  const data = extractJsonAfterMarker(page.text, "ytInitialData");
  if (!data) return [];
  return collectYouTubeItems(data, {
    limit,
    lockups: true,
    fallback: { author: fallback?.author ?? null, authorUrl: fallback?.authorUrl ?? target.replace(/\/videos\/?$/, "") },
  });
}

export function discoverySummary() {
  return { definitions: ALL_DEFINITIONS.length };
}
