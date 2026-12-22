"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useApp } from "./AppProvider";
import { AssetLogo } from "./AssetLogo";
import { PlatformBadge } from "./PlatformBadge";
import { SentimentGauge, SentimentTag } from "./SentimentGauge";
import { fetchJsonCached } from "@/lib/clientCache";
import {
  dominantPercent,
  formatCompact,
  formatDate,
  formatPct,
  formatPrice,
  sentimentShortKey,
  sentimentTone,
} from "@/lib/format";
import type { TranslationKey } from "@/lib/i18n";
import type { MaterialView, SentimentLabelKey } from "@/lib/types";

interface AssetItem {
  symbol: string;
  name: string;
  kind: string;
  market: string;
  price: number | null;
  change24h: number | null;
  materials: number;
  isCatalog: boolean;
}

interface AnalyzedAsset {
  symbol: string;
  name: string;
  kind: string;
  market: string;
  sentiment: number | null;
  reason: string | null;
  reasons: string[];
  method: "claude" | "lexicon" | "none";
}

interface AnalyzeResponse {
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
  assets: AnalyzedAsset[];
  diagnostics: {
    readChars: number;
    source: string;
    transcript: boolean;
    reason: string;
    note?: string;
  };
  error?: string;
}

interface ContextData {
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
    stats: { accuracy: number | null; hits: number; evaluated: number; materials: number };
  } | null;
}

type FilterKey = "all" | "us" | "gpw" | "crypto" | "commodity" | "index" | "other";

const FILTERS: Array<{ key: FilterKey; label: TranslationKey }> = [
  { key: "all", label: "filter.all" },
  { key: "us", label: "filter.us" },
  { key: "gpw", label: "filter.gpw" },
  { key: "crypto", label: "filter.crypto" },
  { key: "commodity", label: "filter.commodity" },
  { key: "index", label: "filter.index" },
  { key: "other", label: "filter.other" },
];

const KIND_KEYS: Record<string, "kind.stock" | "kind.crypto" | "kind.commodity" | "kind.index" | "kind.other"> = {
  stock: "kind.stock",
  crypto: "kind.crypto",
  commodity: "kind.commodity",
  index: "kind.index",
  other: "kind.other",
};

const EXAMPLES = {
  youtube: "https://www.youtube.com/watch?v=EPhxaz7oSHI",
  tiktok: "https://www.tiktok.com/@greatinvestments/video/7713200070866259239",
};

const URL_IN_TEXT =
  /(https?:\/\/[^\s<>"']+|(?:www\.)?(?:[a-z0-9-]+\.)+(?:com|pl|net|org|io|co|app|tv|me|ly|be|gg|xyz|info|eu|de|uk|finance|news|link|to|ai)(?:\/[^\s<>"']*)?)/i;

function sharedInput(url: string | null, text: string | null, title: string | null): string {
  if (url?.trim()) return url.trim();
  if (text?.trim()) {
    const match = text.match(URL_IN_TEXT);
    if (match) return match[1].replace(/[)\]}>.,;!?"']+$/g, "");
    return text.trim();
  }
  return title?.trim() ?? "";
}

function matchesFilter(asset: AssetItem, filter: FilterKey): boolean {
  if (filter === "all") return true;
  if (filter === "us") return asset.kind === "stock" && asset.market === "US";
  if (filter === "gpw") return asset.kind === "stock" && asset.market === "GPW";
  return asset.kind === filter;
}

function Trend({ value }: { value: number | null }) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return <span className="num text-[11.5px] text-faint">—</span>;
  }
  const up = value >= 0;
  return (
    <span className={`num inline-flex items-center gap-1 text-[11.5px] font-medium ${up ? "text-green" : "text-coral"}`}>
      <span aria-hidden className="text-[8px] leading-none">{up ? "▲" : "▼"}</span>
      {formatPct(value)}
    </span>
  );
}

function StarButton({
  active,
  onClick,
  label,
  className = "",
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick();
      }}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-full border transition-all ${
        active
          ? "border-copper/50 bg-copper/15 text-copper shadow-[0_0_18px_-8px_rgba(217,168,106,0.8)]"
          : "border-transparent text-faint hover:border-cream/15 hover:bg-cream/[0.06] hover:text-copper-soft"
      } ${className}`}
    >
      <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden>
        <path d="m12 3.6 2.58 5.23 5.77.84-4.17 4.07.98 5.75L12 16.77 6.84 19.5l.98-5.75L3.65 9.67l5.77-.84L12 3.6Z" />
      </svg>
    </button>
  );
}

export function BriefingPage() {
  const { t, lang, watched, isWatched, toggleWatch, ready } = useApp();

  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [assetsLoading, setAssetsLoading] = useState(true);
  const [assetsError, setAssetsError] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");

  const [input, setInput] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [result, setResult] = useState<AnalyzeResponse | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [reasonsOpen, setReasonsOpen] = useState(true);

  const [context, setContext] = useState<ContextData | null>(null);
  const [contextLoading, setContextLoading] = useState(false);

  const resultRef = useRef<HTMLElement | null>(null);
  const shareHandled = useRef(false);

  const loadAssets = useCallback(async () => {
    setAssetsLoading(true);
    setAssetsError(false);
    try {
      const data = await fetchJsonCached<{ assets: AssetItem[] }>("/api/assets");
      setAssets(Array.isArray(data.assets) ? data.assets : []);
    } catch {
      setAssetsError(true);
    } finally {
      setAssetsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);

  const runAnalysis = useCallback(async (inputOverride?: string) => {
    const value = (inputOverride ?? input).trim();
    if (!value) {
      setAnalysisError(t("briefing.errorEmpty"));
      return;
    }
    setAnalyzing(true);
    setAnalysisError(null);
    setContext(null);
    setContextLoading(false);
    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: value }),
      });
      const data = (await response.json().catch(() => null)) as (AnalyzeResponse & { retryAfterSec?: number; error?: string }) | null;
      if (response.status === 429) {
        setAnalysisError(t("briefing.rateLimited", { sec: data?.retryAfterSec ?? 60 }));
        setResult(null);
        return;
      }
      if (!response.ok || !data || typeof data !== "object" || !Array.isArray(data.assets)) {
        setAnalysisError(t("briefing.errorGeneric"));
        setResult(null);
        return;
      }
      setResult(data);
      const first = data.assets[0]?.symbol ?? null;
      setSelectedSymbol(first);
      setReasonsOpen(true);
      setContext(null);
      window.setTimeout(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
    } catch {
      setAnalysisError(t("briefing.errorGeneric"));
      setResult(null);
    } finally {
      setAnalyzing(false);
    }
  }, [input, t]);

  // Udostępnianie z Androida (share_target): /?title=&text=&url= → automatyczna analiza.
  useEffect(() => {
    if (shareHandled.current) return;
    shareHandled.current = true;
    const params = new URLSearchParams(window.location.search);
    const shared = sharedInput(params.get("url"), params.get("text"), params.get("title"));
    if (!shared) return;
    if (params.has("url") || params.has("text") || params.has("title")) {
      window.history.replaceState({}, "", window.location.pathname);
    }
    setInput(shared);
    void runAnalysis(shared);
  }, [runAnalysis]);

  // Kontekst wybranego aktywa: inne materiały + ocena autora filmu.
  const selectedAsset = useMemo(
    () => result?.assets.find((a) => a.symbol === selectedSymbol) ?? result?.assets[0] ?? null,
    [result, selectedSymbol],
  );

  useEffect(() => {
    if (!result?.ok || !selectedAsset || !result.material) {
      setContext(null);
      return;
    }
    let cancelled = false;
    const params = new URLSearchParams({ symbol: selectedAsset.symbol });
    if (result.material.url) params.set("url", result.material.url);
    if (result.material.author) params.set("author", result.material.author);
    if (result.material.platform) params.set("platform", result.material.platform);
    setContextLoading(true);
    fetch(`/api/context?${params.toString()}`, { cache: "no-store" })
      .then(async (response) => (response.ok ? ((await response.json()) as ContextData) : null))
      .then((data) => {
        if (!cancelled) setContext(data);
      })
      .catch(() => {
        if (!cancelled) setContext(null);
      })
      .finally(() => {
        if (!cancelled) setContextLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [result, selectedAsset]);

  const filteredAssets = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return assets.filter((asset) => {
      if (!matchesFilter(asset, filter)) return false;
      if (!needle) return true;
      return asset.symbol.toLowerCase().includes(needle) || asset.name.toLowerCase().includes(needle);
    });
  }, [assets, filter, query]);

  const filterCounts = useMemo(() => {
    const counts: Record<FilterKey, number> = { all: 0, us: 0, gpw: 0, crypto: 0, commodity: 0, index: 0, other: 0 };
    for (const asset of assets) {
      counts.all++;
      for (const key of FILTERS) {
        if (key.key !== "all" && matchesFilter(asset, key.key)) counts[key.key]++;
      }
    }
    return counts;
  }, [assets]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void runAnalysis();
  }

  function onInputKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void runAnalysis();
    }
  }

  const watchedSet = useMemo(() => new Set(watched.map((w) => w.symbol)), [watched]);
  const catalogCount = useMemo(() => assets.filter((asset) => asset.isCatalog).length, [assets]);

  return (
    <div className="pb-6">
      {/* ── Hero + analiza ─────────────────────────────────────────────── */}
      <section className="pt-5 sm:pt-9">
        <div className="fade-up flex flex-wrap items-end justify-between gap-5">
          <div className="max-w-3xl">
            <div className="flex items-center gap-3">
              <span className="eyebrow">{t("briefing.eyebrow")}</span>
              <span className="h-px w-8 bg-copper/50" aria-hidden />
              <span className="text-[10.5px] font-medium uppercase tracking-[0.16em] text-faint" suppressHydrationWarning>
                {new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", year: "numeric" }).format(new Date())}
              </span>
            </div>
            <h1 className="serif mt-3.5 text-[2.35rem] font-medium leading-[1.02] tracking-[-0.025em] text-cream sm:text-[3.6rem]">
              {t("briefing.title")}
            </h1>
            <p className="mt-4 max-w-2xl text-[14.5px] leading-relaxed text-muted sm:text-[15px]">{t("briefing.subtitle")}</p>
          </div>
          <div className="hidden shrink-0 items-center gap-3 lg:flex">
            <div className="flex -space-x-2.5" aria-hidden>
              {["NVDA", "CDR", "BTC", "AAPL"].map((symbol) => (
                <AssetLogo key={symbol} symbol={symbol} size="sm" className="ring-2 ring-bg" />
              ))}
            </div>
            <div className="text-[11px] leading-tight text-faint">
              <div className="font-semibold uppercase tracking-[0.14em] text-copper/80">{catalogCount || "—"}</div>
              <div>{t("briefing.assetsTitle")}</div>
            </div>
          </div>
        </div>

        <form onSubmit={onSubmit} className="fade-up panel relative mt-7 overflow-hidden p-3 sm:p-4" style={{ animationDelay: "60ms" }}>
          <div className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-copper/60 to-transparent" aria-hidden />
          <label htmlFor="analysis-input" className="sr-only">
            {t("briefing.inputLabel")}
          </label>
          <textarea
            id="analysis-input"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder={t("briefing.placeholder")}
            rows={2}
            maxLength={20_000}
            className="field min-h-[78px] w-full resize-none border-transparent bg-transparent px-3 py-3 text-[15px] leading-relaxed placeholder:text-faint focus:border-transparent focus:bg-transparent focus:shadow-none sm:min-h-[86px] sm:px-4 sm:text-base"
          />
          <div className="mt-1 flex flex-col gap-3 border-t border-cream/[0.07] px-2 pt-3 sm:flex-row sm:items-center sm:justify-between sm:px-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium uppercase tracking-[0.13em] text-faint">{t("briefing.examples")}</span>
              <button
                type="button"
                onClick={() => {
                  setInput(EXAMPLES.youtube);
                  void runAnalysis(EXAMPLES.youtube);
                }}
                disabled={analyzing}
                className="group inline-flex items-center gap-1.5 rounded-full border border-cream/10 bg-cream/[0.035] px-2.5 py-1 text-[11.5px] font-medium text-cream/85 transition-colors hover:border-[#f08a7a]/40 hover:bg-[#f08a7a]/10 disabled:opacity-50"
              >
                <span className="flex h-4 w-4 items-center justify-center rounded-[4px] bg-[#f08a7a]/85 text-[7px] text-bg" aria-hidden>▶</span>
                {t("briefing.exampleYouTube")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setInput(EXAMPLES.tiktok);
                  void runAnalysis(EXAMPLES.tiktok);
                }}
                disabled={analyzing}
                className="group inline-flex items-center gap-1.5 rounded-full border border-cream/10 bg-cream/[0.035] px-2.5 py-1 text-[11.5px] font-medium text-cream/85 transition-colors hover:border-[#8fe0dc]/40 hover:bg-[#8fe0dc]/10 disabled:opacity-50"
              >
                <span className="flex h-4 w-4 items-center justify-center rounded-[4px] bg-[#8fe0dc]/85 text-[9px] font-bold text-bg" aria-hidden>♪</span>
                {t("briefing.exampleTikTok")}
              </button>
            </div>
            <button type="submit" disabled={analyzing} className="btn btn-primary min-w-[132px] self-stretch sm:self-auto">
              {analyzing ? (
                <>
                  <span className="spinner h-3.5 w-3.5" aria-hidden />
                  {t("briefing.analyzing")}
                </>
              ) : (
                <>
                  {t("briefing.analyze")}
                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M3 8h10M9 4l4 4-4 4" />
                  </svg>
                </>
              )}
            </button>
          </div>
        </form>

        {analysisError ? (
          <div role="alert" className="fade-up mt-4 flex items-start gap-3 rounded-2xl border border-coral/25 bg-coral/[0.08] px-4 py-3 text-[13.5px] leading-relaxed text-[#f3c0b4]">
            <span className="mt-[3px] flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-coral/50 text-[10px] font-bold">!</span>
            <span>{analysisError}</span>
          </div>
        ) : null}
      </section>

      {/* ── Wynik analizy ──────────────────────────────────────────────── */}
      {result ? (
        <section ref={resultRef} className="fade-up mt-7 scroll-mt-24" aria-live="polite">
          <div className="panel overflow-hidden">
            {/* Nagłówek materiału */}
            <div className="flex flex-col gap-3 border-b border-cream/[0.07] bg-bg/25 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="eyebrow">{t("briefing.resultTitle")}</span>
                  {result.material ? <PlatformBadge platform={result.material.platform} /> : null}
                  {result.cached ? <span className="chip !border-copper/25 !bg-copper/10 !text-copper-soft">{t("briefing.cached")}</span> : null}
                </div>
                {result.material?.title ? (
                  <h2 className="serif mt-1.5 line-clamp-2 text-[1.25rem] font-medium leading-snug text-cream sm:text-[1.45rem]">{result.material.title}</h2>
                ) : (
                  <h2 className="serif mt-1.5 text-[1.25rem] font-medium text-cream">{t("briefing.resultFrom")}</h2>
                )}
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
                  {result.material?.author ? <span className="font-medium text-cream/85">{result.material.author}</span> : null}
                  {result.material?.publishedAt ? <span>{formatDate(result.material.publishedAt, lang)}</span> : null}
                  {result.material?.engagement ? <span>{formatCompact(result.material.engagement, lang)} views</span> : null}
                </div>
              </div>
              {result.material?.url && /^https?:\/\//.test(result.material.url) ? (
                <a href={result.material.url} target="_blank" rel="noreferrer noopener" className="btn btn-ghost shrink-0 self-start !py-2 !text-[12px] sm:self-center">
                  {t("briefing.open")}
                  <svg viewBox="0 0 14 14" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M5 2.5h6.5V9M11 3 3 11" />
                  </svg>
                </a>
              ) : null}
            </div>

            {!result.ok || result.assets.length === 0 ? (
              <div className="px-5 py-8 sm:px-7">
                <div className="flex items-start gap-3 rounded-2xl border border-coral/20 bg-coral/[0.06] px-4 py-3.5 text-[14px] leading-relaxed text-[#f0c3b9]">
                  <span className="mt-[3px] flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-coral/50 text-[10px] font-bold">!</span>
                  <span>{result.error === "no_content" ? t("briefing.errorNoContent") : t("briefing.errorNoMatch")}</span>
                </div>
                <DiagnosticsRow result={result} />
              </div>
            ) : selectedAsset ? (
              <>
                {/* Zakładki wykrytych aktywów (do 8) */}
                <div className="overflow-x-auto border-b border-cream/[0.07] px-3 py-2.5 sm:px-5">
                  <div className="flex min-w-max items-center gap-1.5" role="tablist" aria-label={t("briefing.detected")}>
                    {result.assets.slice(0, 8).map((asset) => {
                      const active = asset.symbol === selectedAsset.symbol;
                      const tone = sentimentTone(asset.sentiment);
                      const pct = dominantPercent(asset.sentiment);
                      const dotColor = tone === "green" ? "#7CC49B" : tone === "coral" ? "#E48774" : "#9CA8A0";
                      return (
                        <button
                          key={asset.symbol}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setSelectedSymbol(asset.symbol)}
                          className={`flex items-center gap-2 rounded-2xl border px-2.5 py-2 text-left transition-all ${
                            active
                              ? "border-copper/45 bg-copper/[0.09] shadow-[inset_0_1px_0_rgba(243,237,225,0.06)]"
                              : "border-transparent bg-transparent hover:border-cream/10 hover:bg-cream/[0.035]"
                          }`}
                        >
                          <AssetLogo symbol={asset.symbol} size="sm" />
                          <span className="flex flex-col leading-tight">
                            <span className="text-[12.5px] font-semibold tracking-[0.02em] text-cream">{asset.symbol}</span>
                            <span className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-muted">
                              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: dotColor }} aria-hidden />
                              {pct !== null ? `${pct}%` : "—"}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-0 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
                  {/* Lewa kolumna: aktywo, sentyment, powody */}
                  <div className="px-5 py-6 sm:px-7 sm:py-7">
                    <div className="flex items-start gap-4">
                      <AssetLogo symbol={selectedAsset.symbol} size="lg" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          <h3 className="serif text-[1.65rem] font-medium leading-none text-cream sm:text-[1.9rem]">{selectedAsset.name}</h3>
                          <span className="rounded-md border border-cream/10 bg-cream/[0.04] px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.08em] text-muted">{selectedAsset.symbol}</span>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11.5px] text-faint">
                          <span>{t(KIND_KEYS[selectedAsset.kind] ?? "kind.other")}</span>
                          <span aria-hidden>·</span>
                          <span>{selectedAsset.market}</span>
                        </div>
                      </div>
                      <Link href={`/assets/${selectedAsset.symbol}`} className="btn btn-ghost hidden shrink-0 !px-3 !py-1.5 !text-[11.5px] sm:inline-flex">
                        {t("asset.back")}
                        <svg viewBox="0 0 14 14" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                          <path d="M3 7h8M7.5 3.5 11 7l-3.5 3.5" />
                        </svg>
                      </Link>
                    </div>

                    <div className="mt-6">
                      <SentimentGauge sentiment={selectedAsset.sentiment} method={selectedAsset.method} />
                    </div>

                    {selectedAsset.reason ? (
                      <div className="mt-5 rounded-r-xl border-l-2 border-copper/70 bg-copper/[0.055] py-2.5 pl-4 pr-4">
                        <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-copper/80">{t("asset.latestReason")}</div>
                        <p className="mt-1.5 text-[14px] leading-relaxed text-cream/95">{selectedAsset.reason}</p>
                      </div>
                    ) : null}

                    <div className="mt-6">
                      <button
                        type="button"
                        onClick={() => setReasonsOpen((open) => !open)}
                        aria-expanded={reasonsOpen}
                        className="flex w-full items-center justify-between gap-3 text-left"
                      >
                        <span className="flex items-center gap-2 text-[12.5px] font-semibold text-cream">
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-copper/15 text-[10px] font-bold text-copper">
                            {selectedAsset.reasons.length}
                          </span>
                          {t("briefing.reasons")}
                        </span>
                        <svg
                          viewBox="0 0 12 12"
                          className={`h-3 w-3 shrink-0 text-muted transition-transform ${reasonsOpen ? "rotate-180" : ""}`}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden
                        >
                          <path d="m2 4.2 4 4 4-4" />
                        </svg>
                      </button>

                      {reasonsOpen ? (
                        selectedAsset.reasons.length ? (
                          <ol className="mt-3.5 space-y-2.5">
                            {selectedAsset.reasons.map((reason, index) => (
                              <li key={`${index}-${reason.slice(0, 24)}`} className="flex items-start gap-3 rounded-xl border border-cream/[0.06] bg-bg/25 px-3.5 py-3">
                                <span className="serif mt-[-1px] w-5 shrink-0 text-[17px] font-medium leading-6 text-copper">{index + 1}.</span>
                                <span className="text-[13.5px] leading-relaxed text-cream/90">{reason}</span>
                              </li>
                            ))}
                          </ol>
                        ) : (
                          <p className="mt-3 rounded-xl border border-dashed border-cream/10 px-4 py-3.5 text-[13px] leading-relaxed text-muted">{t("briefing.noReasons")}</p>
                        )
                      ) : null}
                    </div>

                    <div className="mt-6 flex flex-wrap items-center gap-2">
                      <Link href={`/assets/${selectedAsset.symbol}`} className="btn btn-primary !py-2.5 !text-[12.5px]">
                        {t("asset.back")} {selectedAsset.symbol}
                        <svg viewBox="0 0 14 14" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                          <path d="M3 7h8M7.5 3.5 11 7l-3.5 3.5" />
                        </svg>
                      </Link>
                      <button
                        type="button"
                        onClick={() => {
                          const item = assets.find((a) => a.symbol === selectedAsset.symbol);
                          toggleWatch({ symbol: selectedAsset.symbol, name: selectedAsset.name, price: item?.price ?? null });
                        }}
                        disabled={!ready}
                        className="btn btn-ghost !py-2.5 !text-[12.5px]"
                      >
                        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill={isWatched(selectedAsset.symbol) ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
                          <path d="m12 3.6 2.58 5.23 5.77.84-4.17 4.07.98 5.75L12 16.77 6.84 19.5l.98-5.75L3.65 9.67l5.77-.84L12 3.6Z" />
                        </svg>
                        {isWatched(selectedAsset.symbol) ? t("briefing.watchRemove") : t("asset.actions.watch")}
                      </button>
                    </div>
                  </div>

                  {/* Prawa kolumna: autor filmu + inne materiały */}
                  <div className="space-y-4 border-t border-cream/[0.07] bg-bg/20 px-5 py-6 sm:px-7 lg:border-l lg:border-t-0">
                    <div className="rounded-2xl border border-cream/[0.07] bg-panel/60 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="eyebrow">{t("briefing.creatorTitle")}</span>
                        {result.material?.author ? <PlatformBadge platform={result.material.platform} /> : null}
                      </div>
                      {contextLoading ? (
                        <div className="mt-3 space-y-2">
                          <div className="pulse-soft h-5 w-32 rounded-md bg-cream/[0.07]" />
                          <div className="pulse-soft h-9 w-24 rounded-md bg-cream/[0.06]" />
                        </div>
                      ) : context?.creator ? (
                        <div className="mt-2.5">
                          <div className="text-[15px] font-semibold text-cream">{context.creator.author}</div>
                          <div className="mt-2 flex items-end gap-3">
                            <div className="serif text-[2.1rem] font-medium leading-none text-copper-soft">
                              {context.creator.stats.accuracy !== null ? `${context.creator.stats.accuracy}%` : "—"}
                            </div>
                            <div className="pb-0.5 text-[11px] leading-tight text-muted">
                              <div>{t("briefing.creatorAccuracy")}</div>
                              <div className="mt-0.5 text-faint">
                                {t("briefing.creatorPredictions")}: {context.creator.stats.hits}/{context.creator.stats.evaluated}
                              </div>
                            </div>
                          </div>
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                            <span className="chip !border-cream/[0.08] !bg-cream/[0.03]">
                              {context.creator.stats.materials} {t("briefing.creatorMaterials")}
                            </span>
                            {context.creator.authorUrl ? (
                              <a href={context.creator.authorUrl} target="_blank" rel="noreferrer noopener" className="link-quiet inline-flex items-center gap-1 text-[12px]">
                                {t("briefing.creatorChannel")}
                                <svg viewBox="0 0 14 14" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                                  <path d="M5 2.5h6.5V9M11 3 3 11" />
                                </svg>
                              </a>
                            ) : null}
                          </div>
                        </div>
                      ) : (
                        <p className="mt-2.5 text-[13px] leading-relaxed text-muted">{t("briefing.creatorUnknown")}</p>
                      )}
                    </div>

                    <div className="rounded-2xl border border-cream/[0.07] bg-panel/60 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="eyebrow">{t("briefing.otherMaterials")}</span>
                        {context?.summary?.count ? <SentimentTag sentiment={context.summary.overall} /> : null}
                      </div>
                      {contextLoading ? (
                        <div className="mt-3 space-y-2.5">
                          {[0, 1, 2].map((i) => (
                            <div key={i} className="pulse-soft h-12 rounded-xl bg-cream/[0.05]" />
                          ))}
                        </div>
                      ) : context && context.materials.length ? (
                        <>
                          <div className="mt-2 text-[11.5px] text-faint">
                            {t("briefing.overallSentiment")}:{" "}
                            <span className="text-muted">
                              {context.summary.count} · {context.summary.positive}+ / {context.summary.negative}− / {context.summary.neutral}~
                            </span>
                          </div>
                          <ul className="mt-3 space-y-2">
                            {context.materials.slice(0, 6).map((material) => (
                              <li key={material.id} className="rounded-xl border border-cream/[0.055] bg-bg/25 p-3 transition-colors hover:border-copper/25">
                                <a href={material.url} target="_blank" rel="noreferrer noopener" className="block">
                                  <div className="flex items-center justify-between gap-2">
                                    <PlatformBadge platform={material.platform} />
                                    <SentimentTag sentiment={material.sentiment} className="!px-1.5 !py-0 !text-[10px]" />
                                  </div>
                                  <div className="mt-1.5 line-clamp-2 text-[12.5px] font-medium leading-snug text-cream/90 hover:text-copper-soft">
                                    {material.title || material.url}
                                  </div>
                                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] text-faint">
                                    <span className="truncate">{material.author || "—"}</span>
                                    <span className="shrink-0">{formatDate(material.publishedAt ?? material.createdAt, lang)}</span>
                                  </div>
                                </a>
                              </li>
                            ))}
                          </ul>
                        </>
                      ) : (
                        <p className="mt-3 text-[13px] leading-relaxed text-muted">{t("briefing.noOtherMaterials")}</p>
                      )}
                    </div>
                  </div>
                </div>

                <DiagnosticsRow result={result} />
              </>
            ) : null}
          </div>
        </section>
      ) : analyzing ? (
        <section className="fade-up panel mt-7 flex items-center gap-4 px-6 py-7">
          <span className="spinner h-5 w-5 shrink-0" aria-hidden />
          <div>
            <div className="text-[14px] font-medium text-cream">{t("briefing.analyzing")}</div>
            <div className="mt-1 text-[12.5px] text-muted">{t("briefing.resultTitle")} — {t("common.loading")}</div>
          </div>
        </section>
      ) : null}

      {/* ── Lista aktywów ──────────────────────────────────────────────── */}
      <section className="mt-12 sm:mt-16">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <span className="eyebrow">01 — {t("briefing.eyebrow")}</span>
            <h2 className="serif mt-2 text-[1.9rem] font-medium leading-none tracking-[-0.02em] text-cream sm:text-[2.35rem]">
              {t("briefing.assetsTitle")}
            </h2>
            <p className="mt-2 text-[13px] text-muted">{t("briefing.assetsSubtitle")}</p>
          </div>
          <div className="relative w-full sm:w-72">
            <label htmlFor="asset-search" className="sr-only">
              {t("briefing.searchPlaceholder")}
            </label>
            <svg viewBox="0 0 20 20" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
              <circle cx="8.6" cy="8.6" r="5.4" />
              <path d="m12.7 12.7 3.6 3.6" />
            </svg>
            <input
              id="asset-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("briefing.searchPlaceholder")}
              className="field py-2.5 pl-10 pr-4 text-[13px]"
              autoComplete="off"
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {FILTERS.map((item) => {
            const active = filter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setFilter(item.key)}
                aria-pressed={active}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                  active
                    ? "border-copper/55 bg-copper/15 text-copper-soft"
                    : "border-cream/10 bg-cream/[0.025] text-muted hover:border-cream/20 hover:text-cream"
                }`}
              >
                {t(item.label)}
                <span className={`tabular text-[10px] ${active ? "text-copper/80" : "text-faint"}`}>{filterCounts[item.key]}</span>
              </button>
            );
          })}
        </div>

        <p className="mt-3 text-[11.5px] leading-relaxed text-faint">{t("briefing.updated")}</p>

        {assetsLoading ? (
          <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {Array.from({ length: 8 }).map((_, index) => (
              <div key={index} className="pulse-soft h-[72px] rounded-2xl border border-cream/[0.06] bg-panel/40" style={{ animationDelay: `${index * 70}ms` }} />
            ))}
          </div>
        ) : assetsError ? (
          <div className="panel mt-5 flex flex-col items-start gap-3 px-5 py-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[13.5px] text-[#f0c3b9]">{t("briefing.loadError")}</p>
            <button type="button" onClick={() => void loadAssets()} className="btn btn-ghost !py-2 !text-[12px]">
              {t("common.retry")}
            </button>
          </div>
        ) : filteredAssets.length === 0 ? (
          <div className="mt-5 rounded-2xl border border-dashed border-cream/10 px-5 py-10 text-center text-[13.5px] text-muted">{t("briefing.noAssets")}</div>
        ) : (
          <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {filteredAssets.map((asset, index) => {
              const watchedActive = watchedSet.has(asset.symbol);
              return (
                <div key={asset.symbol} className="fade-up relative" style={{ animationDelay: `${Math.min(index, 16) * 22}ms` }}>
                  <Link
                    href={`/assets/${asset.symbol}`}
                    className="card-hover flex items-center gap-3 rounded-2xl border border-cream/[0.075] bg-panel/65 p-3 pr-11"
                  >
                    <AssetLogo symbol={asset.symbol} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-semibold tracking-[0.025em] text-cream">{asset.symbol}</span>
                        {!asset.isCatalog ? (
                          <span className="rounded border border-copper/25 bg-copper/10 px-1 py-px text-[8.5px] font-bold uppercase tracking-[0.1em] text-copper">new</span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 truncate text-[12.5px] text-muted">{asset.name}</div>
                      <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-faint">
                        <span>{t(KIND_KEYS[asset.kind] ?? "kind.other")}</span>
                        <span aria-hidden>·</span>
                        <span>{t("briefing.materialsCount", { n: asset.materials })}</span>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="num text-[14px] font-medium text-cream">{formatPrice(asset.price)}</div>
                      <div className="mt-1">
                        <Trend value={asset.change24h} />
                      </div>
                    </div>
                  </Link>
                  <StarButton
                    active={watchedActive}
                    onClick={() => toggleWatch({ symbol: asset.symbol, name: asset.name, price: asset.price })}
                    label={watchedActive ? t("briefing.watchRemove") : t("briefing.watchAdd")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2"
                  />
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function DiagnosticsRow({ result }: { result: AnalyzeResponse }) {
  const { t } = useApp();
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-cream/[0.07] px-5 py-3 text-[11px] text-faint sm:px-7">
      <span className="font-semibold uppercase tracking-[0.14em] text-copper/70">{t("briefing.diagnostics")}</span>
      <span>
        {t("briefing.diagSource")}: <span className="text-muted">{result.diagnostics.source}</span>
      </span>
      <span>
        {t("briefing.diagChars")}: <span className="tabular text-muted">{result.diagnostics.readChars}</span>
      </span>
      <span>
        {t("briefing.diagTranscript")}: <span className="text-muted">{result.diagnostics.transcript ? t("briefing.diagYes") : t("briefing.diagNo")}</span>
      </span>
      <span>
        {t("briefing.diagReason")}: <span className="text-muted">{result.diagnostics.reason}</span>
      </span>
      {result.diagnostics.note ? <span className="text-faint">· {result.diagnostics.note}</span> : null}
    </div>
  );
}
