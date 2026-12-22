import type { Platform } from "./types";
import { parseCompactNumber, parsePublishedDate, stripHtml, truncate } from "./util";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const NEWS_HOSTS =
  /(^|\.)(news\.google\.com|reuters\.com|bloomberg\.com|cnbc\.com|ft\.com|wsj\.com|businessinsider\.com|marketwatch\.com|investing\.com|seekingalpha\.com|yahoo\.com|parkiet\.com|money\.pl|bankier\.pl|stooq\.pl|biznesradar\.pl|pb\.pl|rp\.pl|wyborcza\.biz|forsal\.pl|obserwatorfinansowy\.pl|apnews\.com|bbc\.com|cnn\.com|forbes\.com|theguardian\.com|techcrunch\.com|theverge\.com)$/i;

export interface ParsedInputUrl {
  url: string;
  platform: Platform;
  youtubeId?: string;
  tiktokAuthor?: string;
  tiktokId?: string;
  instagramCode?: string;
  xStatusId?: string;
  blueskyHandle?: string;
  blueskyRkey?: string;
}

export interface FetchedContent {
  url: string;
  platform: Platform;
  title: string | null;
  author: string | null;
  authorUrl: string | null;
  description: string;
  text: string;
  publishedAt: Date | null;
  engagement: number | null;
  source: "oembed" | "html" | "innertube" | "reader" | "text" | "none";
  transcript: boolean;
  readChars: number;
  note?: string;
}

const URL_IN_TEXT =
  /(https?:\/\/[^\s<>"']+|(?:www\.)?(?:[a-z0-9-]+\.)+(?:com|pl|net|org|io|co|app|tv|me|ly|be|gg|xyz|info|eu|de|uk|finance|news|link|to|ai)(?:\/[^\s<>"']*)?)/i;

/** Wyciąga pierwszy link z wklejonego tekstu (np. treści udostępnionej z Androida). */
export function extractFirstUrl(text: string): string | null {
  const match = text.match(URL_IN_TEXT);
  if (!match) return null;
  let value = match[1].trim().replace(/[)\]}>.,;!?"']+$/g, "");
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  return value;
}

export function parseInputUrl(raw: string): ParsedInputUrl | null {
  const value = raw.trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname.includes(".")) return null;
  const host = url.hostname.replace(/^www\./i, "").toLowerCase();
  const path = url.pathname.replace(/\/+$/, "") || "/";

  // YouTube
  let youtubeId: string | undefined;
  if (host === "youtu.be") youtubeId = path.slice(1).split("/")[0];
  else if (host === "youtube.com" || host.endsWith(".youtube.com")) {
    if (path === "/watch") youtubeId = url.searchParams.get("v") ?? undefined;
    else {
      const m = path.match(/^\/(?:shorts|live|embed|v)\/([A-Za-z0-9_-]{6,})/);
      if (m) youtubeId = m[1];
    }
  }
  if (youtubeId) {
    return { url: `https://www.youtube.com/watch?v=${youtubeId}`, platform: "youtube", youtubeId };
  }

  // TikTok
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
    if (host === "vm.tiktok.com" || host === "vt.tiktok.com" || host === "m.tiktok.com") {
      return { url: `https://${host}${path}`, platform: "tiktok" };
    }
    const m = path.match(/^\/@([^/]+)\/video\/(\d+)/);
    if (m) {
      return {
        url: `https://www.tiktok.com/@${m[1]}/video/${m[2]}`,
        platform: "tiktok",
        tiktokAuthor: m[1],
        tiktokId: m[2],
      };
    }
    return { url: `https://www.tiktok.com${path}`, platform: "tiktok" };
  }

  // Instagram
  if (host === "instagram.com" || host.endsWith(".instagram.com")) {
    const m = path.match(/^\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
    return {
      url: `https://www.instagram.com${path}`,
      platform: "instagram",
      instagramCode: m?.[1],
    };
  }

  // X / Twitter
  if (host === "x.com" || host === "twitter.com" || host.endsWith(".x.com")) {
    const m = path.match(/^\/[^/]+\/status\/(\d+)/);
    return { url: `https://x.com${path}`, platform: "x", xStatusId: m?.[1] };
  }

  // Bluesky
  if (host === "bsky.app" || host.endsWith(".bsky.app")) {
    const m = path.match(/^\/profile\/([^/]+)\/post\/([^/]+)/);
    return {
      url: `https://bsky.app${path}`,
      platform: "bluesky",
      blueskyHandle: m?.[1],
      blueskyRkey: m?.[2],
    };
  }

  // Ogólna strona: usuń parametry śledzące.
  const clean = new URL(url.toString());
  clean.hash = "";
  for (const key of [...clean.searchParams.keys()]) {
    if (/^(utm_|fbclid|gclid|mc_|ref|igshid|si)$/i.test(key)) clean.searchParams.delete(key);
  }
  const platform: Platform = NEWS_HOSTS.test(host) ? "news" : "web";
  return { url: clean.toString().replace(/\/$/, ""), platform };
}

export function platformFromUrl(rawUrl: string): Platform {
  return parseInputUrl(rawUrl)?.platform ?? "web";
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

async function fetchJson<T>(url: string, timeoutMs = 10_000): Promise<T | null> {
  const result = await fetchText(url, timeoutMs, { accept: "application/json,text/plain,*/*" });
  if (!result.ok) return null;
  try {
    return JSON.parse(result.text) as T;
  } catch {
    return null;
  }
}

/** Czyta zrównoważony obiekt JSON zaczynający się od markera (np. ytInitialData = {...}). */
export function extractJsonAfterMarker(html: string, marker: string): unknown | null {
  const markerIndex = html.indexOf(marker);
  if (markerIndex < 0) return null;
  const start = html.indexOf("{", markerIndex + marker.length);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const char = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** Odczyt z Jina Reader. JINA_API_KEY (opcjonalnie) podnosi limit. */
async function fetchJina(url: string): Promise<string | null> {
  const headers: Record<string, string> = { accept: "text/plain", "x-no-cache": "true" };
  if (process.env.JINA_API_KEY?.trim()) headers.authorization = `Bearer ${process.env.JINA_API_KEY.trim()}`;
  const result = await fetchText(`https://r.jina.ai/${url}`, 25_000, headers);
  if (!result.ok) return null;
  const text = result.text.trim();
  if (!text || /^<!doctype html/i.test(text) || /<title>403 Forbidden/i.test(text) || text.length < 80) return null;
  return text;
}

function jinaTitle(markdown: string): string | null {
  const match = markdown.match(/^Title:\s*(.+)$/m);
  return match ? stripHtml(match[1].replace(/\s*-\s*YouTube\s*$/i, "").trim()) || null : null;
}

function jinaBody(markdown: string): string {
  const marker = markdown.indexOf("Markdown Content:");
  const body = marker >= 0 ? markdown.slice(marker + "Markdown Content:".length) : markdown;
  return body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/[*_`>|]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const YT_JINA_BOILERPLATE = /^(sign in|tap to unmute|cancel|confirm|share|search|copy link|info|shopping|live|watch full video|more|chapters|transcript|show transcript|subscribe|subscribed|download|playlist|mix)\b/i;

function extractYouTubeDescriptionFromJina(markdown: string): string {
  // W Jina opis filmu występuje po linii "104,062 views • Nov 17, 2026 • #hashtagi" i przed "more".
  const match = markdown.match(/\bviews?\s*•[^\n]*\n+([\s\S]{20,5000}?)\n+\s*more\b/i);
  if (match) {
    const body = stripHtml(jinaBody(match[1]));
    if (body.length > 20 && !/^sign in to confirm/i.test(body)) return body;
  }
  const body = jinaBody(markdown);
  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length >= 80 && !YT_JINA_BOILERPLATE.test(p))
    .filter((p) => !/^https?:\/\//.test(p));
  paragraphs.sort((a, b) => b.length - a.length);
  return paragraphs[0]?.slice(0, 4000) ?? "";
}

function extractTikTokDescriptionFromJina(markdown: string): string {
  const alts = [...markdown.matchAll(/!\[([^\]]{25,600})\]\([^)]+\)/g)].map((m) => stripHtml(m[1].trim()));
  const body = jinaBody(markdown);
  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length >= 40 && !/^(log in|sign up|get coins|company|program|terms|privacy|©)/i.test(p));
  const candidates = [...alts, ...paragraphs].filter((p) => p.length >= 30);
  candidates.sort((a, b) => b.length - a.length);
  return (candidates[0] ?? "").slice(0, 4000);
}

// ── YouTube ────────────────────────────────────────────────────────────────

interface YouTubeCaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
  name?: { simpleText?: string; runs?: Array<{ text?: string }> };
}

interface YouTubePlayerLike {
  playabilityStatus?: { status?: string; reason?: string };
  videoDetails?: {
    title?: string;
    author?: string;
    channelId?: string;
    shortDescription?: string;
    viewCount?: string;
    lengthSeconds?: string;
  };
  microformat?: {
    playerMicroformatRenderer?: {
      publishDate?: string;
      uploadDate?: string;
      ownerProfileUrl?: string;
      ownerChannelName?: string;
      viewCount?: string;
      description?: { simpleText?: string };
    };
  };
  captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: YouTubeCaptionTrack[] } };
}

interface YouTubeOEmbed {
  title?: string;
  author_name?: string;
  author_url?: string;
}

function parseTimedTextJson3(text: string): string {
  try {
    const data = JSON.parse(text) as { events?: Array<{ segs?: Array<{ utf8?: string }> }> };
    return (data.events ?? [])
      .map((event) => (event.segs ?? []).map((seg) => seg.utf8 ?? "").join(""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  } catch {
    return "";
  }
}

function parseTimedTextXml(text: string): string {
  const matches = [...text.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/gi)];
  if (!matches.length) return "";
  return stripHtml(matches.map((m) => m[1]).join(" "));
}

async function fetchTimedText(baseUrl: string): Promise<string> {
  const sep = baseUrl.includes("?") ? "&" : "?";
  const json3 = await fetchText(`${baseUrl}${sep}fmt=json3`, 10_000);
  if (json3.ok && json3.text.trim().startsWith("{")) {
    const parsed = parseTimedTextJson3(json3.text);
    if (parsed.length > 20) return parsed;
  }
  const xml = await fetchText(baseUrl, 10_000);
  if (xml.ok) {
    const parsed = parseTimedTextXml(xml.text);
    if (parsed.length > 20) return parsed;
  }
  return "";
}

async function fetchYouTubeTranscript(tracks: YouTubeCaptionTrack[] | undefined, videoId: string): Promise<string> {
  const list = tracks ?? [];
  const pick = (lang: string) =>
    list.find((t) => (t.languageCode ?? "").toLowerCase().startsWith(lang) && (t.kind === "asr" || t.kind === undefined)) ??
    list.find((t) => (t.languageCode ?? "").toLowerCase().startsWith(lang));

  for (const lang of ["pl", "en"]) {
    const track = pick(lang);
    if (track?.baseUrl) {
      const text = await fetchTimedText(track.baseUrl);
      if (text) return text;
    }
  }
  // Ostatnia szansa: publiczne timedtext (często puste przy blokadzie).
  for (const lang of ["pl", "en"]) {
    for (const url of [
      `https://www.youtube.com/api/timedtext?v=${videoId}&lang=${lang}&fmt=json3`,
      `https://video.google.com/timedtext?lang=${lang}&v=${videoId}`,
    ]) {
      const result = await fetchText(url, 8000);
      if (!result.ok || !result.text.trim()) continue;
      const parsed = result.text.trim().startsWith("{") ? parseTimedTextJson3(result.text) : parseTimedTextXml(result.text);
      if (parsed.length > 20) return parsed;
    }
  }
  return "";
}

async function fetchInnerTubePlayer(videoId: string, html: string): Promise<YouTubePlayerLike | null> {
  const key = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1];
  const version = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1];
  if (!key || !version) return null;
  try {
    const res = await fetch(`https://www.youtube.com/youtubei/v1/player?key=${encodeURIComponent(key)}&prettyPrint=false`, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": UA, "accept-language": "en-US,en;q=0.9" },
      body: JSON.stringify({
        context: { client: { clientName: "WEB", clientVersion: version, hl: "en", gl: "US" } },
        videoId,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as YouTubePlayerLike;
  } catch {
    return null;
  }
}

function parseYouTubePage(html: string): { player: YouTubePlayerLike | null; title: string | null } {
  const player = extractJsonAfterMarker(html, "ytInitialPlayerResponse") as YouTubePlayerLike | null;
  const rawTitle = html.match(/<title>([^<]+)<\/title>/i)?.[1];
  const title = rawTitle ? stripHtml(rawTitle.replace(/\s*-\s*YouTube\s*$/i, "")) : null;
  return { player, title };
}

async function fetchYouTube(parsed: ParsedInputUrl): Promise<FetchedContent> {
  const videoId = parsed.youtubeId ?? "";
  const canonical = parsed.url;
  const base: FetchedContent = {
    url: canonical,
    platform: "youtube",
    title: null,
    author: null,
    authorUrl: null,
    description: "",
    text: "",
    publishedAt: null,
    engagement: null,
    source: "none",
    transcript: false,
    readChars: 0,
  };
  if (!videoId) return base;

  // 1. oEmbed: tytuł, autor, link do kanału.
  const oembed = await fetchJson<YouTubeOEmbed>(
    `https://www.youtube.com/oembed?url=${encodeURIComponent(canonical)}&format=json`,
    9000,
  );
  if (oembed?.title) base.title = truncate(oembed.title, 300);
  if (oembed?.author_name) base.author = truncate(oembed.author_name, 160);
  if (oembed?.author_url) base.authorUrl = oembed.author_url;

  // 2. Strona watch?v= → ytInitialPlayerResponse.
  const pageUrl = `https://www.youtube.com/watch?v=${videoId}&hl=en&bpctr=9999999999&has_verified=1`;
  const page = await fetchText(pageUrl, 15_000, {
    "accept-language": "en-US,en;q=0.9",
    cookie: "CONSENT=YES+cb.20210328-17-p0.en+FX+000; SOCS=CAI",
  });
  let player: YouTubePlayerLike | null = null;
  if (page.ok) {
    const parsedPage = parseYouTubePage(page.text);
    player = parsedPage.player;
    if (!base.title && parsedPage.title) base.title = parsedPage.title;
    // Strona mogła zwrócić LOGIN_REQUIRED (bot check) — wtedy próbujemy InnerTube WEB.
    if (!player?.videoDetails?.shortDescription) {
      const inner = await fetchInnerTubePlayer(videoId, page.text);
      if (inner?.videoDetails?.shortDescription) {
        player = inner;
        base.source = "innertube";
      }
    }
  }

  let description = "";
  let transcriptText = "";
  let source: FetchedContent["source"] = page.ok ? "html" : "none";
  let note: string | undefined;
  const micro = player?.microformat?.playerMicroformatRenderer;
  const details = player?.videoDetails;

  if (details) {
    if (!base.title && details.title) base.title = details.title;
    if (!base.author && (details.author || micro?.ownerChannelName)) base.author = details.author ?? micro?.ownerChannelName ?? null;
    if (!base.authorUrl && micro?.ownerProfileUrl) {
      base.authorUrl = micro.ownerProfileUrl.startsWith("http")
        ? micro.ownerProfileUrl
        : `https://www.youtube.com${micro.ownerProfileUrl}`;
    }
    if (!base.authorUrl && details.channelId) base.authorUrl = `https://www.youtube.com/channel/${details.channelId}`;
    description = (details.shortDescription ?? "").trim();
    const viewRaw = details.viewCount ?? micro?.viewCount;
    if (viewRaw) base.engagement = parseCompactNumber(String(viewRaw));
    const published = micro?.publishDate ?? micro?.uploadDate;
    base.publishedAt = parsePublishedDate(published ?? null);
    if (description) {
      source = base.source === "innertube" ? "innertube" : "html";
    }
    const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    transcriptText = await fetchYouTubeTranscript(tracks, videoId);
  } else if (micro) {
    description = (micro.description?.simpleText ?? "").trim();
    base.publishedAt = parsePublishedDate(micro.publishDate ?? micro.uploadDate ?? null);
    if (micro.viewCount) base.engagement = parseCompactNumber(micro.viewCount);
  }

  // 3. Gdy strona zablokowana (429) lub brak opisu: Jina Reader.
  let jina: string | null = null;
  if (!description && !transcriptText) {
    jina = await fetchJina(canonical);
    if (jina) {
      const fromJina = extractYouTubeDescriptionFromJina(jina);
      if (fromJina) {
        description = fromJina;
        source = "reader";
        note = page.status === 429 ? "youtube_429_reader_fallback" : "youtube_reader_fallback";
      }
      if (!base.title) base.title = jinaTitle(jina);
      // Jina pokazuje linię "104,062 views • Nov 17, 2026" — odzyskujemy z niej datę i wyświetlenia.
      const metaLine = jina.match(/([\d.,]+\s*[KMB]?)\s+views?\s*•\s*([A-Z][a-z]{2,8}\.?\s+\d{1,2},?\s+20\d{2})/i);
      if (metaLine) {
        if (base.engagement === null) base.engagement = parseCompactNumber(metaLine[1]);
        if (!base.publishedAt) base.publishedAt = parsePublishedDate(metaLine[2]);
      }
    }
  }

  if (!description && !transcriptText) {
    // Ostatnia próba: publiczne timedtext.
    transcriptText = await fetchYouTubeTranscript(undefined, videoId);
  }
  if (!description && transcriptText) description = transcriptText;

  if (!description && !transcriptText && base.title) {
    source = "oembed";
    note = page.status === 429 ? "youtube_429_no_description" : "youtube_no_description";
  }
  if (!base.title && !description && !transcriptText) {
    return { ...base, source: "none", note: "youtube_blocked" };
  }

  const hasTranscript = transcriptText.length > 20 && transcriptText !== description;
  const fullText = [base.title ?? "", description, hasTranscript ? transcriptText : ""]
    .filter(Boolean)
    .join("\n\n")
    .trim();
  const storedDescription = truncate([description, hasTranscript ? transcriptText : ""].filter(Boolean).join("\n\n"), 4000);

  return {
    ...base,
    description: storedDescription,
    text: fullText,
    source,
    transcript: hasTranscript,
    readChars: fullText.length,
    note,
  };
}

// ── TikTok ─────────────────────────────────────────────────────────────────

interface TikTokOEmbed {
  title?: string;
  author_name?: string;
  author_url?: string;
}

interface TikWmResponse {
  code?: number;
  msg?: string;
  data?: {
    id?: string;
    title?: string;
    play_count?: number;
    digg_count?: number;
    comment_count?: number;
    share_count?: number;
    create_time?: number;
    author?: { unique_id?: string; nickname?: string };
  };
}

function unescapeJsonString(value: string): string {
  try {
    return JSON.parse(`"${value.replace(/"/g, '\\"')}"`) as string;
  } catch {
    try {
      return JSON.parse(`"${value}"`) as string;
    } catch {
      return value.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    }
  }
}

function parseTikTokPage(html: string): {
  description: string;
  author: string | null;
  publishedAt: Date | null;
  engagement: number | null;
} {
  let description = "";
  const descMatches = [...html.matchAll(/"desc":"((?:[^"\\]|\\.)*)"/g)];
  for (const m of descMatches) {
    const value = unescapeJsonString(m[1]);
    if (value.length > description.length && value !== "-" && !value.startsWith("http")) description = value;
  }
  const author = html.match(/"uniqueId":"([^"]+)"/)?.[1] ?? html.match(/"author":"([^"]+)"/)?.[1] ?? null;
  const createTime = html.match(/"createTime":"?(\d{9,12})"?/)?.[1];
  let publishedAt: Date | null = null;
  if (createTime) {
    const ms = Number(createTime) * (createTime.length <= 10 ? 1000 : 1);
    publishedAt = new Date(ms);
  }
  const play = html.match(/"playCount":(\d+)/)?.[1] ?? html.match(/"playCount":"(\d+)"/)?.[1];
  const engagement = play ? Number(play) : null;
  return { description, author, publishedAt, engagement };
}

async function fetchTikTok(parsed: ParsedInputUrl): Promise<FetchedContent> {
  const canonical = parsed.url;
  const base: FetchedContent = {
    url: canonical,
    platform: "tiktok",
    title: null,
    author: null,
    authorUrl: null,
    description: "",
    text: "",
    publishedAt: null,
    engagement: null,
    source: "none",
    transcript: false,
    readChars: 0,
  };

  const oembed = await fetchJson<TikTokOEmbed>(`https://www.tiktok.com/oembed?url=${encodeURIComponent(canonical)}`, 10_000);
  if (oembed?.title) base.title = truncate(oembed.title, 300);
  if (oembed?.author_name) base.author = truncate(oembed.author_name, 160);
  if (oembed?.author_url) base.authorUrl = oembed.author_url;
  if (parsed.tiktokAuthor) {
    if (!base.author) base.author = parsed.tiktokAuthor;
    if (!base.authorUrl) base.authorUrl = `https://www.tiktok.com/@${parsed.tiktokAuthor}`;
  }
  let source: FetchedContent["source"] = "oembed";
  let note: string | undefined;
  let description = "";

  // 1. tikwm — opis, autor, create_time, wyświetlenia.
  const tikwm = await fetchJson<TikWmResponse>(`https://www.tikwm.com/api/?url=${encodeURIComponent(canonical)}`, 12_000);
  if (tikwm && tikwm.code === 0 && tikwm.data && (tikwm.data.title || tikwm.data.create_time)) {
    const data = tikwm.data;
    description = (data.title ?? "").trim();
    if (data.author?.unique_id) {
      base.author = data.author.nickname ? `${data.author.nickname}` : data.author.unique_id;
      base.authorUrl = `https://www.tiktok.com/@${data.author.unique_id}`;
    }
    if (data.create_time) base.publishedAt = new Date(data.create_time * 1000);
    if (typeof data.play_count === "number") base.engagement = data.play_count;
    source = "html";
    note = "tikwm";
  }

  // 2. Strona TikTok: JSON z "desc".
  if (!description) {
    const page = await fetchText(canonical, 15_000, { cookie: "tt_webid_v2=1" });
    if (page.ok && page.text.length > 5000) {
      const fromPage = parseTikTokPage(page.text);
      if (fromPage.description) {
        description = fromPage.description;
        source = "html";
        note = "tiktok_html";
        if (!base.publishedAt) base.publishedAt = fromPage.publishedAt;
        if (base.engagement === null) base.engagement = fromPage.engagement;
        if (!base.author && fromPage.author) base.author = fromPage.author;
        if (!base.authorUrl && fromPage.author) base.authorUrl = `https://www.tiktok.com/@${fromPage.author}`;
      }
    }
  }

  // 3. Jina Reader: alt-teksty miniaturek zawierają opisy filmów.
  if (!description) {
    const jina = await fetchJina(canonical);
    if (jina) {
      const fromJina = extractTikTokDescriptionFromJina(jina);
      if (fromJina) {
        description = fromJina;
        source = "reader";
        note = "tiktok_reader_fallback";
      }
      if (!base.title) base.title = jinaTitle(jina);
    }
  }

  if (description && !base.title) base.title = truncate(description.split(/[.!?\n]/)[0] || description, 140);
  if (!description && !base.title) {
    return { ...base, source: "none", note: "tiktok_blocked" };
  }
  if (!description) {
    source = "oembed";
    note = "tiktok_no_description";
  }

  const fullText = [base.title ?? "", description].filter(Boolean).join("\n\n").trim();
  return {
    ...base,
    description: truncate(description, 4000),
    text: fullText,
    source,
    transcript: false,
    readChars: fullText.length,
    note,
  };
}

// ── Bluesky ────────────────────────────────────────────────────────────────

interface BskyPostThreadResponse {
  thread?: {
    post?: {
      author?: { handle?: string; displayName?: string };
      record?: { text?: string; createdAt?: string };
      likeCount?: number;
      repostCount?: number;
      replyCount?: number;
      quoteCount?: number;
    };
  };
}

async function fetchBluesky(parsed: ParsedInputUrl): Promise<FetchedContent | null> {
  if (!parsed.blueskyHandle || !parsed.blueskyRkey) return null;
  const atUri = `at://${parsed.blueskyHandle}/app.bsky.feed.post/${parsed.blueskyRkey}`;
  const data = await fetchJson<BskyPostThreadResponse>(
    `https://api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=${encodeURIComponent(atUri)}&depth=0`,
    10_000,
  );
  const post = data?.thread?.post;
  const text = post?.record?.text?.trim();
  if (!post || !text) return null;
  const handle = post.author?.handle ?? parsed.blueskyHandle;
  const author = post.author?.displayName?.trim() || `@${handle}`;
  const title = truncate(text.split(/\n+/)[0] || text, 140);
  const fullText = `${title}\n\n${text}`;
  return {
    url: parsed.url,
    platform: "bluesky",
    title,
    author,
    authorUrl: `https://bsky.app/profile/${handle}`,
    description: truncate(text, 4000),
    text: fullText,
    publishedAt: parsePublishedDate(post.record?.createdAt ?? null),
    engagement: (post.likeCount ?? 0) + (post.repostCount ?? 0) + (post.replyCount ?? 0) + (post.quoteCount ?? 0),
    source: "html",
    transcript: false,
    readChars: fullText.length,
    note: "bluesky_api",
  };
}

// ── Ogólny HTML / wiadomości / Instagram / X ───────────────────────────────

function findMeta(html: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${escaped}["'][^>]*content=["']([^"']*)["'][^>]*>`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name|itemprop)=["']${escaped}["'][^>]*>`, "i"),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return stripHtml(match[1]);
  }
  return null;
}

function findJsonLdValue(html: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(new RegExp(`"${escaped}"\\s*:\\s*"([^"]{2,300})"`, "i"));
  return match ? stripHtml(match[1]) : null;
}

function parseGenericHtml(html: string): {
  title: string | null;
  description: string;
  author: string | null;
  publishedAt: Date | null;
} {
  const rawTitle = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const title = findMeta(html, "og:title") ?? findMeta(html, "twitter:title") ?? (rawTitle ? stripHtml(rawTitle) : null);
  const candidates = [
    findMeta(html, "og:description"),
    findMeta(html, "twitter:description"),
    findMeta(html, "description"),
    findMeta(html, "article:description"),
    findJsonLdValue(html, "description"),
  ].filter((v): v is string => Boolean(v && v.trim().length > 20));
  candidates.sort((a, b) => b.length - a.length);
  const description = (candidates[0] ?? "").trim();
  const author =
    findMeta(html, "author") ??
    findMeta(html, "article:author") ??
    findJsonLdValue(html, "author") ??
    null;
  const publishedRaw =
    findMeta(html, "article:published_time") ??
    findMeta(html, "datePublished") ??
    findJsonLdValue(html, "datePublished") ??
    findMeta(html, "pubdate") ??
    findMeta(html, "date");
  return {
    title: title ? truncate(title, 300) : null,
    description,
    author: author && author.length < 160 ? author.replace(/^@/, "") : null,
    publishedAt: parsePublishedDate(publishedRaw),
  };
}

async function fetchGeneric(parsed: ParsedInputUrl): Promise<FetchedContent> {
  const base: FetchedContent = {
    url: parsed.url,
    platform: parsed.platform,
    title: null,
    author: null,
    authorUrl: null,
    description: "",
    text: "",
    publishedAt: null,
    engagement: null,
    source: "none",
    transcript: false,
    readChars: 0,
  };
  let source: FetchedContent["source"] = "html";
  let note: string | undefined;

  // Dla Instagrama/X strona bywa pustym login-wallem — od razu dopuszczamy Jina.
  const page = await fetchText(parsed.url, 15_000);
  let parsedHtml = page.ok ? parseGenericHtml(page.text) : null;

  if (parsedHtml) {
    base.title = parsedHtml.title;
    base.author = parsedHtml.author;
    base.publishedAt = parsedHtml.publishedAt;
    base.description = parsedHtml.description;
  }

  const tooThin = !base.description || base.description.length < 60 || (parsed.platform === "x" && /log in|sign in|javascript/i.test(base.description));
  if (tooThin) {
    const jina = await fetchJina(parsed.url);
    if (jina) {
      const body = jinaBody(jina);
      const candidate = truncate(body, 5000);
      if (candidate.length > base.description.length) {
        base.description = candidate;
        source = "reader";
        note = "reader_fallback";
      }
      if (!base.title) base.title = jinaTitle(jina);
      if (!base.publishedAt) base.publishedAt = parsePublishedDate(jina.match(/^Published Time:\s*(.+)$/m)?.[1] ?? null);
      if (!base.author) base.author = jina.match(/^Author:\s*(.+)$/m)?.[1]?.trim() ?? null;
    }
  }

  if (!base.title && !base.description) {
    // Ostatnia deska ratunku: sam <title> ze strony.
    const rawTitle = page.ok ? page.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] : null;
    if (rawTitle) {
      base.title = truncate(stripHtml(rawTitle), 300);
      source = "oembed";
    }
  }
  if (!base.title && !base.description) {
    return { ...base, source: "none", note: "page_blocked" };
  }
  if (!base.description) {
    source = "oembed";
    note = "no_description";
  }

  const fullText = [base.title ?? "", base.description].filter(Boolean).join("\n\n").trim();
  return {
    ...base,
    platform: parsed.platform,
    description: truncate(base.description, 4000),
    text: fullText,
    source,
    transcript: false,
    readChars: fullText.length,
    note,
  };
}

/** Pobiera treść materiału w kolejności: oEmbed → strona/API → InnerTube → Jina Reader. */
export async function fetchContent(rawUrl: string): Promise<FetchedContent> {
  const parsed = parseInputUrl(rawUrl);
  if (!parsed) {
    return {
      url: rawUrl,
      platform: "web",
      title: null,
      author: null,
      authorUrl: null,
      description: "",
      text: "",
      publishedAt: null,
      engagement: null,
      source: "none",
      transcript: false,
      readChars: 0,
      note: "invalid_url",
    };
  }

  try {
    if (parsed.platform === "youtube") return await fetchYouTube(parsed);
    if (parsed.platform === "tiktok") return await fetchTikTok(parsed);
    if (parsed.platform === "bluesky") {
      const fromApi = await fetchBluesky(parsed);
      if (fromApi) return fromApi;
    }
    return await fetchGeneric(parsed);
  } catch (error) {
    return {
      url: parsed.url,
      platform: parsed.platform,
      title: null,
      author: null,
      authorUrl: null,
      description: "",
      text: "",
      publishedAt: null,
      engagement: null,
      source: "none",
      transcript: false,
      readChars: 0,
      note: error instanceof Error ? error.message.slice(0, 120) : "fetch_failed",
    };
  }
}

/** Materiał tekstowy wklejony bez linku (platform = manual). */
export function textContent(text: string): FetchedContent {
  const clean = text.replace(/\r/g, "").trim();
  const firstLine = clean.split(/\n+/).find((l) => l.trim().length > 0) ?? clean;
  return {
    url: `manual://${hashText(clean)}`,
    platform: "manual",
    title: truncate(firstLine, 140),
    author: null,
    authorUrl: null,
    description: truncate(clean, 4000),
    text: clean,
    publishedAt: new Date(),
    engagement: null,
    source: "text",
    transcript: false,
    readChars: clean.length,
  };
}

function hashText(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
