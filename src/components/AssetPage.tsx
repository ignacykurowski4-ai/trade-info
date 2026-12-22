"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useApp } from "./AppProvider";
import { AccuracyChart } from "./AccuracyChart";
import { AssetLogo } from "./AssetLogo";
import { PlatformBadge } from "./PlatformBadge";
import { PriceChart } from "./PriceChart";
import { SentimentGauge, SentimentTag } from "./SentimentGauge";
import { HttpError, fetchJsonCached } from "@/lib/clientCache";
import {
  dominantPercent,
  formatCompact,
  formatDate,
  formatPct,
  formatPrice,
  priceUnit,
  sentimentShortKey,
  sentimentTone,
} from "@/lib/format";
import type { TranslationKey } from "@/lib/i18n";
import type { MaterialView, Period, SentimentLabelKey, TimelineBucket } from "@/lib/types";

interface AssetAuthor {
  author: string;
  authorUrl: string | null;
  platform: string;
  materials: number;
  engagement: number;
  sentiment: number | null;
  global: { accuracy: number | null; hits: number; evaluated: number; materials: number };
}

interface AssetDetail {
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
  authors: AssetAuthor[];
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

const PERIODS: Array<{ key: Period; label: TranslationKey }> = [
  { key: "24h", label: "asset.period.24h" },
  { key: "7d", label: "asset.period.7d" },
  { key: "30d", label: "asset.period.30d" },
  { key: "all", label: "asset.period.all" },
  { key: "since", label: "asset.period.since" },
];

const PLATFORMS: Array<{ key: string; label: TranslationKey }> = [
  { key: "all", label: "platform.all" },
  { key: "youtube", label: "platform.youtube" },
  { key: "tiktok", label: "platform.tiktok" },
  { key: "instagram", label: "platform.instagram" },
  { key: "x", label: "platform.x" },
  { key: "bluesky", label: "platform.bluesky" },
  { key: "web", label: "platform.web" },
  { key: "news", label: "platform.news" },
];

const KIND_KEYS: Record<string, TranslationKey> = {
  stock: "kind.stock",
  crypto: "kind.crypto",
  commodity: "kind.commodity",
  index: "kind.index",
  other: "kind.other",
};

function BigTrend({ value }: { value: number | null }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const up = value >= 0;
  return (
    <span
      className={`num inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12.5px] font-semibold ${
        up ? "border-green/25 bg-green/10 text-green" : "border-coral/25 bg-coral/10 text-coral"
      }`}
    >
      <span aria-hidden className="text-[8px] leading-none">{up ? "▲" : "▼"}</span>
      {formatPct(value)}
    </span>
  );
}

function StatCard({ label, value, tone = "default", hint }: { label: string; value: string | number; tone?: "default" | "green" | "coral" | "copper"; hint?: string }) {
  const color = tone === "green" ? "text-green" : tone === "coral" ? "text-coral" : tone === "copper" ? "text-copper-soft" : "text-cream";
  return (
    <div className="min-w-0 rounded-2xl border border-cream/[0.065] bg-bg/25 px-3.5 py-3">
      <div className="min-h-[2rem] text-[10px] font-semibold uppercase leading-4 tracking-[0.11em] text-faint [overflow-wrap:anywhere]">{label}</div>
      <div className={`serif mt-1.5 text-[1.55rem] font-medium leading-none ${color}`}>{value}</div>
      {hint ? <div className="mt-1.5 text-[10.5px] text-faint">{hint}</div> : null}
    </div>
  );
}

export function AssetPage({ symbol }: { symbol: string }) {
  const { t, lang, watched, ready, toggleWatch, isWatched } = useApp();
  const upper = symbol.toUpperCase();

  const [period, setPeriod] = useState<Period>("30d");
  const [platform, setPlatform] = useState("all");
  const [data, setData] = useState<AssetDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<"notFound" | "failed" | null>(null);
  const [nonce, setNonce] = useState(0);
  const [showChart, setShowChart] = useState(false);
  const [chartData, setChartData] = useState<Array<{ date: string; close: number }> | null>(null);
  const [chartLoading, setChartLoading] = useState(false);

  const watchedItem = watched.find((item) => item.symbol === upper) ?? null;
  const watchedActive = isWatched(upper);

  useEffect(() => {
    if (period === "since" && ready && !watchedItem) setPeriod("30d");
  }, [period, watchedItem, ready]);

  useEffect(() => {
    if (!ready) return;
    if (period === "since" && !watchedItem) return;
    let cancelled = false;
    const params = new URLSearchParams({ period, platform });
    if (watchedItem) {
      params.set("addedAt", watchedItem.addedAt);
      if (watchedItem.addedPrice !== null) params.set("addedPrice", String(watchedItem.addedPrice));
    }
    const url = `/api/assets/${encodeURIComponent(upper)}?${params.toString()}`;
    setLoading(true);
    setError(null);
    fetchJsonCached<AssetDetail>(url, { cacheKey: url })
      .then((detail) => {
        if (cancelled) return;
        setData(detail);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof HttpError && err.status === 404) {
          setError("notFound");
          setData(null);
        } else {
          setError("failed");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [upper, period, platform, watchedItem, ready, nonce]);

  const loadChart = useCallback(async () => {
    if (period === "since" && !watchedItem) return;
    setChartLoading(true);
    try {
      const params = new URLSearchParams({ period, platform, chart: "1" });
      if (watchedItem) {
        params.set("addedAt", watchedItem.addedAt);
        if (watchedItem.addedPrice !== null) params.set("addedPrice", String(watchedItem.addedPrice));
      }
      const response = await fetch(`/api/assets/${encodeURIComponent(upper)}?${params.toString()}`, { cache: "no-store" });
      if (!response.ok) {
        setChartData([]);
        return;
      }
      const detail = (await response.json()) as AssetDetail;
      setChartData(Array.isArray(detail.chart) ? detail.chart : []);
    } catch {
      setChartData([]);
    } finally {
      setChartLoading(false);
    }
  }, [upper, period, platform, watchedItem]);

  useEffect(() => {
    if (showChart) void loadChart();
  }, [showChart, loadChart, nonce]);

  if (error === "notFound") {
    return (
      <div className="mx-auto max-w-xl pt-16 text-center">
        <AssetLogo symbol={upper} size="xl" className="mx-auto" />
        <h1 className="serif mt-5 text-4xl font-medium text-cream">{upper}</h1>
        <p className="mt-2 text-sm text-muted">{t("asset.notFound")}</p>
        <Link href="/" className="btn btn-primary mt-6">
          {t("asset.back")}
        </Link>
      </div>
    );
  }

  if (!data) {
    if (error === "failed" || (!loading && !ready)) {
      return (
        <div className="panel mx-auto mt-10 max-w-xl px-6 py-8 text-center">
          <p className="text-[14px] text-[#f0c3b9]">{t("asset.loadError")}</p>
          <button type="button" onClick={() => setNonce((n) => n + 1)} className="btn btn-ghost mt-4">
            {t("common.retry")}
          </button>
        </div>
      );
    }
    return (
      <div className="pt-3">
        <div className="pulse-soft h-4 w-28 rounded bg-cream/[0.06]" />
        <div className="panel mt-5 h-64 animate-pulse" />
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="panel h-72 animate-pulse" />
          <div className="panel h-72 animate-pulse" />
        </div>
      </div>
    );
  }

  const unit = priceUnit(data);
  const overallTone = sentimentTone(data.stats.overall);
  const brokerUrl = `https://www.google.com/search?q=${encodeURIComponent(`${data.name} ${data.symbol} ${data.market === "GPW" ? "GPW akcje" : "stock price"}`)}`;
  const since = data.since ?? (watchedItem ? { addedAt: watchedItem.addedAt, addedPrice: watchedItem.addedPrice, currentPrice: data.price, changePct: null } : null);
  const sinceChange =
    since?.changePct ??
    (since?.addedPrice && since?.currentPrice && since.addedPrice > 0 ? ((since.currentPrice - since.addedPrice) / since.addedPrice) * 100 : null);

  return (
    <div className="pb-6">
      {/* ── Nagłówek aktywa ────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <Link href="/" className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted transition-colors hover:text-copper-soft">
          <svg viewBox="0 0 14 14" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M11 7H3M6.5 3.5 3 7l3.5 3.5" />
          </svg>
          {t("asset.back")}
        </Link>
        <div className="flex items-center gap-1.5 text-[11px] text-faint">
          <span>{loading ? t("asset.loading").replace("…", "") : t("asset.live")}</span>
          {loading ? <span className="spinner h-3 w-3" aria-hidden /> : <span className="h-1.5 w-1.5 rounded-full bg-green" aria-hidden />}
        </div>
      </div>

      {error === "failed" ? (
        <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-coral/25 bg-coral/[0.07] px-4 py-3 text-[13px] text-[#f0c3b9]">
          <span>{t("asset.loadError")}</span>
          <button type="button" onClick={() => setNonce((n) => n + 1)} className="btn btn-ghost !py-1.5 !text-[11.5px]">
            {t("common.retry")}
          </button>
        </div>
      ) : null}

      <section className="fade-up panel relative mt-4 overflow-hidden">
        <div className="pointer-events-none absolute inset-x-16 top-0 h-px bg-gradient-to-r from-transparent via-copper/55 to-transparent" aria-hidden />
        <div className="grid grid-cols-1 gap-6 p-5 sm:p-7 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)] lg:gap-9">
          <div>
            <div className="flex items-start gap-4 sm:gap-5">
              <AssetLogo symbol={data.symbol} size="xl" />
              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md border border-copper/25 bg-copper/10 px-1.5 py-0.5 text-[10.5px] font-bold tracking-[0.1em] text-copper-soft">{data.symbol}</span>
                  {!data.isCatalog ? <span className="chip !border-copper/25 !bg-copper/10 !py-0 !text-[9.5px] !text-copper">new</span> : null}
                  <span className="chip !py-0 !text-[10px]">{t(KIND_KEYS[data.kind] ?? "kind.other")}</span>
                  <span className="chip !py-0 !text-[10px]">{data.market}</span>
                </div>
                <h1 className="serif mt-2 text-[2.05rem] font-medium leading-[1.03] tracking-[-0.025em] text-cream sm:text-[2.75rem]">{data.name}</h1>
                <div className="mt-2.5 text-[12px] text-muted">
                  {t("briefing.materialsCount", { n: data.materialsTotal })}
                </div>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-end gap-x-4 gap-y-2">
              <div className="flex items-baseline gap-2">
                <span className="num text-[2.4rem] font-medium leading-none tracking-[-0.035em] text-cream sm:text-[3rem]">{formatPrice(data.price)}</span>
                {unit ? <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">{unit}</span> : null}
              </div>
              <div className="pb-1">
                <BigTrend value={data.change24h} />
              </div>
            </div>
            <div className="mt-2 text-[11px] text-faint">
              {data.price === null
                ? t("asset.priceNoData")
                : data.priceUpdatedAt
                  ? `${formatDate(data.priceUpdatedAt, lang, true)}`
                  : t("asset.priceNoData")}
            </div>

            <div className="mt-6">
              <SentimentGauge sentiment={data.stats.overall} />
            </div>

            {data.latestReason ? (
              <div className="mt-5 rounded-r-xl border-l-2 border-copper/70 bg-copper/[0.055] py-2.5 pl-4 pr-4">
                <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-copper/80">{t("asset.latestReason")}</div>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-cream/95">{data.latestReason}</p>
              </div>
            ) : null}
          </div>

          <div className="flex flex-col justify-between gap-5 border-t border-cream/[0.07] pt-5 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-1">
            <div className="rounded-2xl border border-cream/[0.065] bg-bg/25 p-4">
              <div className="eyebrow">{t("asset.sinceTitle")}</div>
              {watchedItem && since ? (
                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
                  <div>
                    <div className="text-[10px] uppercase tracking-[0.1em] text-faint">{t("asset.addedPrice")}</div>
                    <div className="num mt-0.5 text-[15px] text-cream">{formatPrice(since.addedPrice)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-[0.1em] text-faint">{t("asset.currentPrice")}</div>
                    <div className="num mt-0.5 text-[15px] text-cream">{formatPrice(data.price)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-[0.1em] text-faint">{t("asset.addedDate")}</div>
                    <div className="mt-0.5 text-[12.5px] text-muted">{formatDate(watchedItem.addedAt, lang)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-[0.1em] text-faint">{t("asset.changeSince")}</div>
                    <div className={`num mt-0.5 text-[15px] font-semibold ${sinceChange === null ? "text-faint" : sinceChange >= 0 ? "text-green" : "text-coral"}`}>
                      {sinceChange === null ? "—" : formatPct(sinceChange)}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-[12.5px] leading-relaxed text-muted">{t("asset.noSince")}</p>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setShowChart((open) => !open)}
                aria-expanded={showChart}
                className={`btn !py-2.5 !text-[12.5px] ${showChart ? "btn-primary" : "btn-ghost"}`}
              >
                <svg viewBox="0 0 18 18" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M2.5 14.5h13M4 11.5l3-3.5 2.7 2 3.8-5" />
                </svg>
                {t("asset.actions.chart")}
              </button>
              <a href={brokerUrl} target="_blank" rel="noreferrer noopener" className="btn btn-ghost !py-2.5 !text-[12.5px]">
                <svg viewBox="0 0 18 18" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M3 14.5h12M4.5 14.5V8M9 14.5V5.5M13.5 14.5V10M2.5 7.5 9 3l6.5 4.5" />
                </svg>
                {t("asset.actions.broker")}
              </a>
              <button
                type="button"
                onClick={() => toggleWatch({ symbol: data.symbol, name: data.name, price: data.price })}
                disabled={!ready}
                className={`btn !py-2.5 !text-[12.5px] ${watchedActive ? "!border-copper/45 !bg-copper/15 !text-copper-soft" : "btn-ghost"}`}
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill={watchedActive ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
                  <path d="m12 3.6 2.58 5.23 5.77.84-4.17 4.07.98 5.75L12 16.77 6.84 19.5l.98-5.75L3.65 9.67l5.77-.84L12 3.6Z" />
                </svg>
                {watchedActive ? t("briefing.watchRemove") : t("asset.actions.watch")}
              </button>
              <button
                type="button"
                onClick={() => setNonce((n) => n + 1)}
                className="btn btn-ghost !py-2.5 !text-[12.5px]"
                aria-label={t("asset.actions.refresh")}
              >
                <svg viewBox="0 0 18 18" className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M14.5 9a5.5 5.5 0 1 1-1.7-4M14.5 3v3.5H11" />
                </svg>
                {t("asset.actions.refresh")}
              </button>
            </div>
          </div>
        </div>

        {/* Wykres ceny */}
        {showChart ? (
          <div className="fade-up border-t border-cream/[0.07] bg-bg/20 px-5 py-5 sm:px-7">
            <div className="mb-2 flex items-center justify-between gap-3">
              <div>
                <div className="eyebrow">{t("asset.actions.chart")}</div>
                <div className="serif mt-1 text-[1.2rem] font-medium text-cream">{t("asset.chartTitle")}</div>
              </div>
              <button type="button" onClick={() => setShowChart(false)} className="btn btn-ghost !px-3 !py-1.5 !text-[11.5px]">
                {t("common.close")}
              </button>
            </div>
            {chartLoading && !chartData?.length ? (
              <div className="flex h-44 items-center justify-center gap-2 text-[13px] text-muted">
                <span className="spinner h-4 w-4" aria-hidden />
                {t("asset.chartLoading")}
              </div>
            ) : chartData && chartData.length > 1 ? (
              <PriceChart data={chartData} label={t("asset.chartTitle")} unit={unit} />
            ) : (
              <div className="flex h-44 items-center justify-center rounded-2xl border border-dashed border-cream/10 text-[13px] text-muted">{t("asset.chartEmpty")}</div>
            )}
          </div>
        ) : null}
      </section>

      {/* ── Filtry ─────────────────────────────────────────────────────── */}
      <section className="mt-5 flex flex-col gap-4 rounded-2xl border border-cream/[0.07] bg-panel/45 px-4 py-4 sm:flex-row sm:items-end sm:justify-between sm:px-5">
        <div>
          <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-faint">{t("asset.period")}</div>
          <div className="flex flex-wrap gap-1.5">
            {PERIODS.map((item) => {
              const active = period === item.key;
              const disabled = item.key === "since" && !watchedItem;
              return (
                <button
                  key={item.key}
                  type="button"
                  disabled={disabled}
                  title={disabled ? t("asset.noSince") : undefined}
                  aria-pressed={active}
                  onClick={() => setPeriod(item.key)}
                  className={`rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                    active
                      ? "border-copper/55 bg-copper/15 text-copper-soft"
                      : disabled
                        ? "cursor-not-allowed border-cream/[0.05] text-faint/50"
                        : "border-cream/10 text-muted hover:border-cream/20 hover:text-cream"
                  }`}
                >
                  {t(item.label)}
                </button>
              );
            })}
          </div>
        </div>
        <div className="sm:w-52">
          <label htmlFor="platform-filter" className="mb-2 block text-[10px] font-semibold uppercase tracking-[0.16em] text-faint">
            {t("asset.platform")}
          </label>
          <div className="relative">
            <select
              id="platform-filter"
              value={platform}
              onChange={(event) => setPlatform(event.target.value)}
              className="field cursor-pointer appearance-none py-2 pl-3 pr-9 text-[12.5px] font-medium"
            >
              {PLATFORMS.map((item) => (
                <option key={item.key} value={item.key}>
                  {t(item.label)}
                </option>
              ))}
            </select>
            <svg viewBox="0 0 12 12" className="pointer-events-none absolute right-3 top-1/2 h-2.5 w-2.5 -translate-y-1/2 text-muted" aria-hidden>
              <path d="M2 4.2 6 8 10 4.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        </div>
      </section>

      {/* ── Podsumowanie okresu + wykres trafności ─────────────────────── */}
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <section className="panel p-5 sm:p-6">
          <div className="eyebrow">{t("asset.inPeriod")}</div>
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <StatCard label={t("asset.total")} value={data.stats.total} tone="copper" />
            <StatCard label={t("asset.videos")} value={data.stats.videos} />
            <StatCard label={t("asset.positive")} value={data.stats.positive} tone="green" />
            <StatCard label={t("asset.negative")} value={data.stats.negative} tone="coral" />
            <StatCard label={t("asset.neutral")} value={data.stats.neutral} />
            <StatCard label={t("asset.unscored")} value={data.stats.unscored} />
          </div>
          <div className="mt-4 rounded-2xl border border-cream/[0.065] bg-bg/25 px-4 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">{t("asset.overall")}</div>
              <SentimentTag sentiment={data.stats.overall} />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className={`serif text-[2rem] font-medium leading-none ${overallTone === "green" ? "text-green" : overallTone === "coral" ? "text-coral" : "text-cream"}`}>
                {dominantPercent(data.stats.overall) !== null ? `${dominantPercent(data.stats.overall)}%` : "—"}
              </span>
              <span className={`text-[13px] ${overallTone === "green" ? "text-green" : overallTone === "coral" ? "text-coral" : "text-muted"}`}>
                {t(sentimentShortKey(data.stats.overall))}
              </span>
            </div>
          </div>
        </section>

        <section className="panel p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="eyebrow">02 — {t("asset.accuracy")}</div>
              <h2 className="serif mt-1.5 text-[1.55rem] font-medium leading-none text-cream">{t("asset.accuracyChart")}</h2>
            </div>
            <span className="chip !text-[10px]">{t(data.bucket === "day" ? "asset.bucketDay" : "asset.bucketMonth")}</span>
          </div>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">{t("asset.accuracyChartSub")}</p>
          <div className="mt-3">
            <AccuracyChart timeline={data.timeline} />
          </div>
        </section>
      </div>

      {/* ── Najpopularniejsze materiały ────────────────────────────────── */}
      <section className="panel mt-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="eyebrow">03 — {t("asset.engagement")}</div>
            <h2 className="serif mt-1.5 text-[1.6rem] font-medium leading-none text-cream">{t("asset.topMaterials")}</h2>
          </div>
          <span className="chip !text-[10px]">{t("platform.all")}</span>
        </div>

        {data.materials.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-dashed border-cream/10 px-5 py-8 text-center text-[13px] text-muted">{t("asset.noMaterials")}</div>
        ) : (
          <div className="mt-4 space-y-2">
            {data.materials.map((material, index) => (
              <article key={material.id} className="group rounded-2xl border border-cream/[0.065] bg-bg/25 p-3.5 transition-colors hover:border-copper/25 sm:p-4">
                <div className="flex items-start gap-3 sm:gap-4">
                  <span className="serif mt-0.5 w-6 shrink-0 text-[1.15rem] font-medium leading-6 text-copper/70">{String(index + 1).padStart(2, "0")}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <PlatformBadge platform={material.platform} />
                      <SentimentTag sentiment={material.sentiment} className="!px-1.5 !py-0 !text-[10px]" />
                    </div>
                    {/^https?:\/\//.test(material.url) ? (
                      <a href={material.url} target="_blank" rel="noreferrer noopener" className="mt-1.5 block text-[14px] font-medium leading-snug text-cream transition-colors hover:text-copper-soft">
                        {material.title || material.url}
                      </a>
                    ) : (
                      <span className="mt-1.5 block text-[14px] font-medium leading-snug text-cream">{material.title || material.url}</span>
                    )}
                    {material.reason ? (
                      <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-muted">{material.reason}</p>
                    ) : null}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-faint">
                      {material.author ? <span className="font-medium text-muted">{material.author}</span> : null}
                      <span>{formatDate(material.publishedAt ?? material.createdAt, lang)}</span>
                      {material.engagement !== null ? (
                        <span className="inline-flex items-center gap-1 text-muted">
                          <svg viewBox="0 0 12 12" className="h-2.5 w-2.5" fill="currentColor" aria-hidden>
                            <path d="M2.5 1.8 10 6l-7.5 4.2V1.8Z" />
                          </svg>
                          {formatCompact(material.engagement, lang)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* ── Autorzy ────────────────────────────────────────────────────── */}
      {data.authors.length > 0 ? (
        <section className="panel mt-4 p-5 sm:p-6">
          <div className="eyebrow">04 — {t("asset.authorsEyebrow")}</div>
          <h2 className="serif mt-1.5 text-[1.6rem] font-medium leading-none text-cream">{t("asset.authors")}</h2>
          <div className="mt-4 overflow-x-auto">
            <div className="min-w-[640px]">
              <div className="grid grid-cols-[minmax(0,1.5fr)_92px_110px_150px_160px] gap-3 border-b border-cream/[0.07] px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
                <span>{t("creators.creator")}</span>
                <span className="text-right">{t("asset.authorMaterials")}</span>
                <span className="text-right">{t("asset.engagement")}</span>
                <span className="text-right">{t("asset.overall")}</span>
                <span className="text-right">{t("asset.accuracyShort")}</span>
              </div>
              {data.authors.map((author) => (
                <div key={`${author.author}|${author.platform}`} className="grid grid-cols-[minmax(0,1.5fr)_92px_110px_150px_160px] items-center gap-3 border-b border-cream/[0.045] px-3 py-3 last:border-b-0">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <PlatformBadge platform={author.platform} className="!px-1.5 !text-[9px]" />
                    {author.authorUrl ? (
                      <a href={author.authorUrl} target="_blank" rel="noreferrer noopener" className="truncate text-[13px] font-medium text-cream hover:text-copper-soft">
                        {author.author}
                      </a>
                    ) : (
                      <span className="truncate text-[13px] font-medium text-cream">{author.author}</span>
                    )}
                  </div>
                  <span className="num text-right text-[13px] text-cream">{author.materials}</span>
                  <span className="num text-right text-[13px] text-muted">{formatCompact(author.engagement, lang)}</span>
                  <span className="text-right">
                    <SentimentTag sentiment={author.sentiment} className="!px-1.5 !py-0 !text-[10px]" />
                  </span>
                  <span className="num text-right text-[13px]">
                    {author.global.accuracy !== null ? (
                      <>
                        <span className="font-semibold text-copper-soft">{author.global.accuracy}%</span>
                        <span className="ml-1 text-[11px] text-faint">
                          ({author.global.hits}/{author.global.evaluated})
                        </span>
                      </>
                    ) : (
                      <span className="text-faint">—</span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
