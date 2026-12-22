import type { Lang, SentimentLabelKey } from "./types";
import { translate, type TranslationKey as DictKey } from "./i18n";

export type { TranslationKey } from "./i18n";

/** Procent dominującego wydźwięku: 0..1 → 50..100%. */
export function dominantPercent(sentiment: number | null | undefined): number | null {
  if (sentiment === null || sentiment === undefined || Number.isNaN(sentiment)) return null;
  const clamped = Math.min(1, Math.max(0, Math.abs(sentiment)));
  return Math.round(50 + clamped * 50);
}

export function sentimentLabelKey(sentiment: number | null | undefined): SentimentLabelKey {
  if (sentiment === null || sentiment === undefined || Number.isNaN(sentiment)) return "sentiment.none";
  if (sentiment > 0.15) return "sentiment.positive";
  if (sentiment < -0.15) return "sentiment.negative";
  return "sentiment.neutral";
}

export function sentimentShortKey(sentiment: number | null | undefined): DictKey {
  if (sentiment === null || sentiment === undefined || Number.isNaN(sentiment)) return "sentiment.noneShort";
  if (sentiment > 0.15) return "sentiment.positiveShort";
  if (sentiment < -0.15) return "sentiment.negativeShort";
  return "sentiment.neutralShort";
}

export function sentimentTone(sentiment: number | null | undefined): "green" | "coral" | "muted" {
  if (sentiment === null || sentiment === undefined || Number.isNaN(sentiment)) return "muted";
  if (sentiment > 0.15) return "green";
  if (sentiment < -0.15) return "coral";
  return "muted";
}

export function formatPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  let digits = 2;
  if (abs > 0 && abs < 0.01) digits = 6;
  else if (abs < 1) digits = 4;
  try {
    return new Intl.NumberFormat("en-US", { minimumFractionDigits: abs < 1 ? Math.min(digits, 4) : 2, maximumFractionDigits: digits }).format(value);
  } catch {
    return value.toFixed(digits);
  }
}

export function formatPct(value: number | null | undefined, withSign = true): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const sign = withSign && value > 0 ? "+" : "";
  const abs = Math.abs(value);
  const digits = abs < 10 ? 2 : 2;
  return `${sign}${value.toFixed(digits)}%`;
}

export function formatCompact(value: number | null | undefined, lang: Lang = "en"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  try {
    return new Intl.NumberFormat(lang, { notation: "compact", maximumFractionDigits: 1 }).format(value);
  } catch {
    return String(value);
  }
}

export function formatNumber(value: number | null | undefined, lang: Lang = "en"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  try {
    return new Intl.NumberFormat(lang).format(value);
  } catch {
    return String(value);
  }
}

export function formatDate(iso: string | null | undefined, lang: Lang = "en", withTime = false): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat(lang, {
      day: "numeric",
      month: "short",
      year: "numeric",
      ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function formatMonthLabel(key: string, lang: Lang): string {
  // key: YYYY-MM lub YYYY-MM-DD
  const parts = key.split("-").map(Number);
  if (parts.length < 2 || !parts[0] || !parts[1]) return key;
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] ?? 1));
  try {
    return new Intl.DateTimeFormat(lang, { month: "short", ...(parts[2] ? { day: "numeric" } : {}), timeZone: "UTC" }).format(date);
  } catch {
    return key;
  }
}

export function platformKey(platform: string | null | undefined): DictKey {
  switch ((platform ?? "").toLowerCase()) {
    case "youtube":
      return "platform.youtube";
    case "tiktok":
      return "platform.tiktok";
    case "instagram":
      return "platform.instagram";
    case "x":
      return "platform.x";
    case "bluesky":
      return "platform.bluesky";
    case "news":
      return "platform.news";
    case "manual":
      return "platform.manual";
    default:
      return "platform.web";
  }
}

export function platformTone(platform: string | null | undefined): string {
  switch ((platform ?? "").toLowerCase()) {
    case "youtube":
      return "text-[#f08a7a] border-[#f08a7a]/25 bg-[#f08a7a]/10";
    case "tiktok":
      return "text-[#8fe0dc] border-[#8fe0dc]/25 bg-[#8fe0dc]/10";
    case "instagram":
      return "text-[#e3a1c9] border-[#e3a1c9]/25 bg-[#e3a1c9]/10";
    case "x":
      return "text-[#d5d8d2] border-[#d5d8d2]/25 bg-[#d5d8d2]/10";
    case "bluesky":
      return "text-[#8fbcf5] border-[#8fbcf5]/25 bg-[#8fbcf5]/10";
    case "news":
      return "text-copper border-copper/25 bg-copper/10";
    case "manual":
      return "text-[#c9b7e8] border-[#c9b7e8]/25 bg-[#c9b7e8]/10";
    default:
      return "text-muted border-cream/10 bg-cream/5";
  }
}

export function priceUnit(asset: { kind?: string | null; market?: string | null; symbol?: string | null }): string {
  const symbol = (asset.symbol ?? "").toUpperCase();
  if (asset.kind === "index") return "pts";
  if (asset.market === "GPW" || ["WIG", "WIG20"].includes(symbol)) return "PLN";
  if (asset.kind === "crypto" || asset.market === "US" || asset.market === "commodity") return "USD";
  return "";
}

export function effectiveIso(publishedAt: string | null | undefined, createdAt: string | null | undefined): string | null {
  return publishedAt ?? createdAt ?? null;
}

export function clampPercentPosition(sentiment: number | null | undefined): number {
  if (sentiment === null || sentiment === undefined || Number.isNaN(sentiment)) return 50;
  return Math.round((Math.min(1, Math.max(-1, sentiment)) + 1) * 50);
}

// Re-export dla wygody komponentów klienckich.
export { translate };
export type { Lang };
