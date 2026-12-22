export type Lang = "en" | "pl" | "de" | "es" | "fr" | "it" | "pt" | "nl";

export type AssetKind = "stock" | "crypto" | "commodity" | "index" | "other";

export type Platform =
  | "youtube"
  | "tiktok"
  | "instagram"
  | "x"
  | "bluesky"
  | "web"
  | "news"
  | "manual";

export type Period = "24h" | "7d" | "30d" | "all" | "since";

export type SentimentLabelKey =
  | "sentiment.positive"
  | "sentiment.negative"
  | "sentiment.neutral"
  | "sentiment.none";

export interface CatalogAsset {
  symbol: string;
  name: string;
  kind: AssetKind;
  market: string;
  yahooSymbol?: string;
  coingeckoId?: string;
  aliases?: string[];
  ambiguous?: boolean;
}

export interface AnalysisAsset {
  symbol: string;
  name: string;
  kind: string;
  market: string;
  sentiment: number | null;
  reason: string | null;
  reasons: string[];
  method: "claude" | "lexicon" | "none";
}

export interface Diagnostics {
  readChars: number;
  source: "oembed" | "html" | "innertube" | "reader" | "text" | "cache" | "none";
  transcript: boolean;
  reason: "ok" | "no_content" | "no_match" | "cached";
  note?: string;
}

export interface CreatorStats {
  accuracy: number | null;
  hits: number;
  evaluated: number;
  materials: number;
}

export interface MaterialView {
  id: number;
  assetSymbol: string;
  platform: string;
  url: string;
  title: string | null;
  author: string | null;
  authorUrl: string | null;
  description: string | null;
  sentiment: number | null;
  sentimentMethod: string;
  reason: string | null;
  reasons: string[];
  engagement: number | null;
  publishedAt: string | null;
  createdAt: string;
}

export interface TimelineBucket {
  key: string;
  label: string;
  evaluated: number;
  hits: number;
  cumulativeAccuracy: number | null;
}
