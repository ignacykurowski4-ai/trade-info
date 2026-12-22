"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "./AppProvider";
import { AssetLogo } from "./AssetLogo";
import { fetchJsonCached } from "@/lib/clientCache";
import { formatDate, formatPct, formatPrice } from "@/lib/format";

interface AssetItem {
  symbol: string;
  name: string;
  kind: string;
  price: number | null;
  change24h: number | null;
}

function Trend({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return <span className="num text-[12.5px] text-faint">—</span>;
  const up = value >= 0;
  return (
    <span className={`num inline-flex items-center gap-1 text-[12.5px] font-medium ${up ? "text-green" : "text-coral"}`}>
      <span aria-hidden className="text-[8px] leading-none">{up ? "▲" : "▼"}</span>
      {formatPct(value)}
    </span>
  );
}

export function WatchedPage() {
  const { t, lang, watched, removeWatch, ready, watchRevision } = useApp();
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    fetchJsonCached<{ assets: AssetItem[] }>("/api/assets", { cacheKey: "/api/assets" })
      .then((data) => {
        if (!cancelled) setAssets(Array.isArray(data.assets) ? data.assets : []);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [watchRevision]);

  const assetMap = useMemo(() => new Map(assets.map((asset) => [asset.symbol, asset])), [assets]);

  const rows = watched.map((item) => {
    const live = assetMap.get(item.symbol);
    const currentPrice = live?.price ?? null;
    const changeSince =
      item.addedPrice !== null && currentPrice !== null && item.addedPrice > 0
        ? ((currentPrice - item.addedPrice) / item.addedPrice) * 100
        : null;
    return { item, live, currentPrice, changeSince };
  });

  return (
    <div className="pb-6 pt-5 sm:pt-8">
      <div className="fade-up flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <span className="eyebrow">{t("nav.watched")}</span>
          <h1 className="serif mt-2.5 text-[2.3rem] font-medium leading-[1.03] tracking-[-0.025em] text-cream sm:text-[3.1rem]">{t("watched.title")}</h1>
          <p className="mt-3 text-[14px] leading-relaxed text-muted">{t("watched.subtitle")}</p>
        </div>
        {ready && watched.length > 0 ? (
          <span className="chip !border-copper/25 !bg-copper/10 !px-3 !py-1.5 !text-[11.5px] !text-copper-soft">
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="currentColor" aria-hidden>
              <path d="m12 3.6 2.58 5.23 5.77.84-4.17 4.07.98 5.75L12 16.77 6.84 19.5l.98-5.75L3.65 9.67l5.77-.84L12 3.6Z" />
            </svg>
            {t("watched.count", { n: watched.length })}
          </span>
        ) : null}
      </div>

      {!ready ? (
        <div className="mt-7 space-y-2.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="pulse-soft h-[78px] rounded-2xl border border-cream/[0.06] bg-panel/40" />
          ))}
        </div>
      ) : watched.length === 0 ? (
        <div className="panel fade-up mt-7 flex flex-col items-center px-6 py-14 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full border border-copper/25 bg-copper/10 text-copper">
            <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden>
              <path d="m12 3.6 2.58 5.23 5.77.84-4.17 4.07.98 5.75L12 16.77 6.84 19.5l.98-5.75L3.65 9.67l5.77-.84L12 3.6Z" />
            </svg>
          </div>
          <p className="mt-5 max-w-md text-[14px] leading-relaxed text-muted">{t("watched.empty")}</p>
          <Link href="/" className="btn btn-primary mt-6">
            {t("watched.goBriefing")}
            <svg viewBox="0 0 14 14" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M3 7h8M7.5 3.5 11 7l-3.5 3.5" />
            </svg>
          </Link>
        </div>
      ) : (
        <>
          {loadError ? (
            <div className="mt-5 rounded-2xl border border-coral/20 bg-coral/[0.06] px-4 py-3 text-[12.5px] text-[#f0c3b9]">{t("briefing.loadError")}</div>
          ) : null}

          <div className="panel fade-up mt-6 overflow-hidden">
            {/* Nagłówek tabeli (desktop) */}
            <div className="hidden grid-cols-[minmax(0,1.6fr)_110px_100px_115px_120px_120px_48px] items-center gap-3 border-b border-cream/[0.07] bg-bg/25 px-5 py-3 text-[10px] font-semibold uppercase tracking-[0.12em] text-faint md:grid">
              <span>{t("nav.briefing")}</span>
              <span className="text-right">{t("watched.currentPrice")}</span>
              <span className="text-right">{t("watched.change24h")}</span>
              <span className="text-right">{t("watched.addedPrice")}</span>
              <span className="text-right">{t("watched.addedAt")}</span>
              <span className="text-right">{t("watched.changeSince")}</span>
              <span className="sr-only">{t("watched.remove")}</span>
            </div>

            {rows.map(({ item, live, currentPrice, changeSince }) => (
              <div key={item.symbol} className="border-b border-cream/[0.055] last:border-b-0">
                {/* Desktop */}
                <div className="hidden grid-cols-[minmax(0,1.6fr)_110px_100px_115px_120px_120px_48px] items-center gap-3 px-5 py-4 transition-colors hover:bg-cream/[0.02] md:grid">
                  <Link href={`/assets/${item.symbol}`} className="flex min-w-0 items-center gap-3">
                    <AssetLogo symbol={item.symbol} size="md" />
                    <span className="min-w-0">
                      <span className="block text-[14px] font-semibold tracking-[0.02em] text-cream">{item.symbol}</span>
                      <span className="mt-0.5 block truncate text-[12px] text-muted">{live?.name ?? item.name}</span>
                    </span>
                  </Link>
                  <span className="num text-right text-[14px] font-medium text-cream">{formatPrice(currentPrice)}</span>
                  <span className="text-right">
                    <Trend value={live?.change24h ?? null} />
                  </span>
                  <span className="num text-right text-[13.5px] text-muted">{formatPrice(item.addedPrice)}</span>
                  <span className="text-right text-[12px] text-muted">{formatDate(item.addedAt, lang)}</span>
                  <span className="text-right">
                    {changeSince === null ? (
                      <span className="text-faint">—</span>
                    ) : (
                      <span className={`num text-[13.5px] font-semibold ${changeSince >= 0 ? "text-green" : "text-coral"}`}>{formatPct(changeSince)}</span>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeWatch(item.symbol)}
                    aria-label={`${t("watched.remove")} ${item.symbol}`}
                    title={t("watched.remove")}
                    className="inline-flex h-8 w-8 items-center justify-center justify-self-end rounded-full border border-transparent text-faint transition-colors hover:border-coral/30 hover:bg-coral/10 hover:text-coral"
                  >
                    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
                      <path d="m4 4 8 8M12 4l-8 8" />
                    </svg>
                  </button>
                </div>

                {/* Mobile */}
                <div className="p-4 md:hidden">
                  <div className="flex items-center gap-3">
                    <Link href={`/assets/${item.symbol}`} className="flex min-w-0 flex-1 items-center gap-3">
                      <AssetLogo symbol={item.symbol} size="md" />
                      <span className="min-w-0">
                        <span className="block text-[14px] font-semibold tracking-[0.02em] text-cream">{item.symbol}</span>
                        <span className="mt-0.5 block truncate text-[12px] text-muted">{live?.name ?? item.name}</span>
                      </span>
                    </Link>
                    <div className="text-right">
                      <div className="num text-[15px] font-medium text-cream">{formatPrice(currentPrice)}</div>
                      <div className="mt-0.5">
                        <Trend value={live?.change24h ?? null} />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeWatch(item.symbol)}
                      aria-label={`${t("watched.remove")} ${item.symbol}`}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-faint transition-colors hover:bg-coral/10 hover:text-coral"
                    >
                      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
                        <path d="m4 4 8 8M12 4l-8 8" />
                      </svg>
                    </button>
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-2 border-t border-cream/[0.055] pt-3">
                    <div>
                      <div className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-faint">{t("watched.addedPrice")}</div>
                      <div className="num mt-0.5 text-[12.5px] text-muted">{formatPrice(item.addedPrice)}</div>
                    </div>
                    <div>
                      <div className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-faint">{t("watched.addedAt")}</div>
                      <div className="mt-0.5 text-[12px] text-muted">{formatDate(item.addedAt, lang)}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-faint">{t("watched.changeSince")}</div>
                      <div className={`num mt-0.5 text-[13px] font-semibold ${changeSince === null ? "text-faint" : changeSince >= 0 ? "text-green" : "text-coral"}`}>
                        {changeSince === null ? "—" : formatPct(changeSince)}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {loading ? (
            <div className="mt-3 flex items-center gap-2 text-[11.5px] text-faint">
              <span className="spinner h-3 w-3" aria-hidden />
              {t("common.loading")}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
