"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useApp } from "./AppProvider";
import { AssetLogo } from "./AssetLogo";
import { PlatformBadge } from "./PlatformBadge";
import { SentimentTag } from "./SentimentGauge";
import { formatCompact, formatDate } from "@/lib/format";
import { LANG_LABELS } from "@/lib/language";
import type { Lang } from "@/lib/types";

interface CreatorView {
  author: string;
  authorUrl: string | null;
  platform: string;
  materials: number;
  accuracy: number | null;
  hits: number;
  evaluated: number;
  assets: Array<{ symbol: string; name: string; count: number }>;
  recent: Array<{
    symbol: string;
    name: string;
    title: string | null;
    url: string;
    platform: string;
    sentiment: number | null;
    reason: string | null;
    publishedAt: string | null;
    createdAt: string;
    engagement: number | null;
  }>;
}

const AVATAR_TONES = [
  "from-copper/30 to-copper/5 text-copper-soft border-copper/30",
  "from-green/25 to-green/5 text-green border-green/25",
  "from-coral/25 to-coral/5 text-coral border-coral/25",
  "from-[#8fa6d9]/25 to-[#8fa6d9]/5 text-[#a9bbe3] border-[#8fa6d9]/25",
  "from-[#c39bd3]/25 to-[#c39bd3]/5 text-[#d3b4e0] border-[#c39bd3]/25",
];

function avatarTone(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 33 + name.charCodeAt(i)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

export function CreatorsPage() {
  const { t, lang, ready } = useApp();
  const [creators, setCreators] = useState<CreatorView[]>([]);
  const [dataLang, setDataLang] = useState<Lang | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async (targetLang: Lang) => {
    setLoading(true);
    setError(false);
    try {
      const response = await fetch(`/api/creators?lang=${encodeURIComponent(targetLang)}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as { lang?: Lang; creators?: CreatorView[] };
      setCreators(Array.isArray(data.creators) ? data.creators : []);
      setDataLang(data.lang ?? targetLang);
    } catch {
      setError(true);
      setCreators([]);
      setDataLang(targetLang);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    setExpanded(null);
    void load(lang);
  }, [lang, ready, nonce, load]);

  const activeLang = dataLang ?? lang;

  return (
    <div className="pb-6 pt-5 sm:pt-8">
      <div className="fade-up flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <span className="eyebrow">{t("creators.title")}</span>
          <h1 className="serif mt-2.5 text-[2.3rem] font-medium leading-[1.03] tracking-[-0.025em] text-cream sm:text-[3.1rem]">{t("creators.title")}</h1>
          <p className="mt-3 text-[14px] leading-relaxed text-muted">{t("creators.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="chip !px-3 !py-1.5 !text-[11.5px]">
            {t("lang.label")}: <span className="font-semibold text-copper-soft">{LANG_LABELS[activeLang]}</span>
          </span>
          <span className="chip !px-3 !py-1.5 !text-[11.5px]">
            {creators.length} {t("nav.creators").toLowerCase()}
          </span>
        </div>
      </div>

      {loading && !creators.length ? (
        <div className="mt-7 space-y-2.5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="pulse-soft h-[82px] rounded-2xl border border-cream/[0.06] bg-panel/40" style={{ animationDelay: `${i * 80}ms` }} />
          ))}
        </div>
      ) : error && !creators.length ? (
        <div className="panel mt-7 flex flex-col items-start gap-3 px-5 py-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[13.5px] text-[#f0c3b9]">{t("creators.loadError")}</p>
          <button type="button" onClick={() => setNonce((n) => n + 1)} className="btn btn-ghost !py-2 !text-[12px]">
            {t("common.retry")}
          </button>
        </div>
      ) : creators.length === 0 ? (
        <div className="panel fade-up mt-7 flex flex-col items-center px-6 py-14 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full border border-copper/25 bg-copper/10 text-copper">
            <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <circle cx="9" cy="8" r="3.2" />
              <path d="M3.5 19c.4-3.1 2.6-5 5.5-5s5.1 1.9 5.5 5M16 5.5a3 3 0 0 1 0 5.8M18.5 19c-.2-2-1-3.5-2.4-4.4" />
            </svg>
          </div>
          <p className="mt-5 max-w-lg text-[14px] leading-relaxed text-muted">{t("creators.empty")}</p>
        </div>
      ) : (
        <>
          <div className="panel fade-up mt-7 overflow-hidden">
            <div className="hidden grid-cols-[52px_minmax(0,1.6fr)_100px_180px_130px_120px] items-center gap-3 border-b border-cream/[0.07] bg-bg/25 px-5 py-3 text-[10px] font-semibold uppercase tracking-[0.12em] text-faint md:grid">
              <span>{t("creators.rank")}</span>
              <span>{t("creators.creator")}</span>
              <span className="text-right">{t("creators.materials")}</span>
              <span>{t("creators.accuracy")}</span>
              <span className="text-right">{t("creators.hits")}</span>
              <span />
            </div>

            {creators.map((creator, index) => {
              const key = `${creator.author}|${creator.platform}`;
              const open = expanded === key;
              return (
                <div key={key} className="border-b border-cream/[0.055] last:border-b-0">
                  <div className="grid grid-cols-[38px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-4 transition-colors hover:bg-cream/[0.018] sm:px-5 md:grid-cols-[52px_minmax(0,1.6fr)_100px_180px_130px_120px]">
                    <span className="serif text-[1.25rem] font-medium text-copper/75 md:text-[1.45rem]">{String(index + 1).padStart(2, "0")}</span>

                    <div className="flex min-w-0 items-center gap-3">
                      <span className={`serif hidden h-11 w-11 shrink-0 items-center justify-center rounded-full border bg-gradient-to-br text-[14px] font-semibold sm:flex ${avatarTone(creator.author)}`} aria-hidden>
                        {initials(creator.author)}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          {creator.authorUrl ? (
                            <a href={creator.authorUrl} target="_blank" rel="noreferrer noopener" className="truncate text-[14.5px] font-semibold text-cream hover:text-copper-soft">
                              {creator.author}
                            </a>
                          ) : (
                            <span className="truncate text-[14.5px] font-semibold text-cream">{creator.author}</span>
                          )}
                          <PlatformBadge platform={creator.platform} className="!px-1.5 !text-[9px]" />
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-faint md:hidden">
                          <span>{t("briefing.materialsCount", { n: creator.materials })}</span>
                          <span className="text-copper-soft">
                            {creator.accuracy !== null ? `${creator.accuracy}%` : "—"} · {creator.hits}/{creator.evaluated}
                          </span>
                        </div>
                      </div>
                    </div>

                    <span className="hidden text-right md:block">
                      <span className="num text-[14px] text-cream">{creator.materials}</span>
                    </span>

                    <div className="hidden md:block">
                      {creator.accuracy !== null ? (
                        <div>
                          <div className="flex items-baseline gap-1.5">
                            <span className="serif text-[1.45rem] font-medium leading-none text-copper-soft">{creator.accuracy}%</span>
                            <span className="text-[10px] text-faint">{t("asset.accuracy")}</span>
                          </div>
                          <div className="mt-1.5 h-1 w-full max-w-[140px] overflow-hidden rounded-full bg-cream/[0.08]">
                            <div className="h-full rounded-full bg-gradient-to-r from-copper/70 to-green/80" style={{ width: `${creator.accuracy}%` }} />
                          </div>
                        </div>
                      ) : (
                        <span className="serif text-[1.4rem] leading-none text-faint" title={t("creators.noAccuracy")}>
                          —
                        </span>
                      )}
                    </div>

                    <span className="hidden text-right md:block">
                      <span className="num block text-[14px] text-cream">
                        {creator.hits}
                        <span className="text-faint"> / {creator.evaluated}</span>
                      </span>
                      <span className="mt-0.5 block text-[10.5px] text-faint">{t("creators.accuracy")}</span>
                    </span>

                    <div className="flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() => setExpanded(open ? null : key)}
                        aria-expanded={open}
                        className="btn btn-ghost !px-3 !py-1.5 !text-[11px]"
                      >
                        <span className="hidden sm:inline">{open ? t("creators.hide") : t("creators.show")}</span>
                        <svg viewBox="0 0 12 12" className={`h-2.5 w-2.5 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                          <path d="m2 4.2 4 4 4-4" />
                        </svg>
                      </button>
                    </div>
                  </div>

                  {open ? (
                    <div className="fade-up border-t border-cream/[0.055] bg-bg/25 px-4 py-5 sm:px-5 md:pl-[84px]">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap gap-2">
                          <span className="chip !border-cream/[0.08] !bg-cream/[0.03]">
                            {t("creators.materials")}: <span className="font-semibold text-cream">{creator.materials}</span>
                          </span>
                          <span className="chip !border-cream/[0.08] !bg-cream/[0.03]">
                            {t("briefing.creatorPredictions")}: <span className="font-semibold text-cream">{creator.hits}/{creator.evaluated}</span>
                          </span>
                        </div>
                        {creator.authorUrl ? (
                          <a href={creator.authorUrl} target="_blank" rel="noreferrer noopener" className="btn btn-ghost !py-1.5 !text-[11.5px]">
                            {t("creators.channel")}
                            <svg viewBox="0 0 14 14" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                              <path d="M5 2.5h6.5V9M11 3 3 11" />
                            </svg>
                          </a>
                        ) : null}
                      </div>

                      <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
                        <div>
                          <div className="text-[10px] font-semibold uppercase tracking-[0.15em] text-faint">{t("creators.assets")}</div>
                          {creator.assets.length ? (
                            <div className="mt-2.5 flex flex-wrap gap-2">
                              {creator.assets.map((asset) => (
                                <Link
                                  key={asset.symbol}
                                  href={`/assets/${asset.symbol}`}
                                  className="inline-flex items-center gap-2 rounded-full border border-cream/10 bg-panel/70 py-1 pl-1 pr-2.5 text-[11.5px] text-cream/90 transition-colors hover:border-copper/35 hover:text-copper-soft"
                                >
                                  <AssetLogo symbol={asset.symbol} size="xs" />
                                  <span className="font-semibold">{asset.symbol}</span>
                                  <span className="text-faint">{asset.count}</span>
                                </Link>
                              ))}
                            </div>
                          ) : (
                            <p className="mt-2 text-[12.5px] text-muted">{t("common.noData")}</p>
                          )}
                        </div>

                        <div>
                          <div className="text-[10px] font-semibold uppercase tracking-[0.15em] text-faint">{t("creators.recent")}</div>
                          {creator.recent.length ? (
                            <ul className="mt-2.5 space-y-2">
                              {creator.recent.map((item, recentIndex) => {
                                const isHttp = /^https?:\/\//.test(item.url);
                                return (
                                  <li key={`${item.url}-${item.symbol}-${recentIndex}`} className="rounded-xl border border-cream/[0.06] bg-panel/55 px-3.5 py-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex items-center gap-2">
                                        <SentimentTag sentiment={item.sentiment} className="!px-1.5 !py-0 !text-[10px]" />
                                        <Link href={`/assets/${item.symbol}`} className="text-[11.5px] font-semibold text-copper-soft hover:underline">
                                          {item.symbol}
                                        </Link>
                                        <span className="text-[11px] text-faint">{item.name}</span>
                                      </div>
                                      <span className="text-[10.5px] text-faint">{formatDate(item.publishedAt ?? item.createdAt, lang)}</span>
                                    </div>
                                    {isHttp ? (
                                      <a href={item.url} target="_blank" rel="noreferrer noopener" className="mt-1.5 block text-[13px] font-medium leading-snug text-cream hover:text-copper-soft">
                                        {item.title || item.url}
                                      </a>
                                    ) : (
                                      <span className="mt-1.5 block text-[13px] font-medium leading-snug text-cream">{item.title || item.url}</span>
                                    )}
                                    {item.reason ? <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-muted">{item.reason}</p> : null}
                                  </li>
                                );
                              })}
                            </ul>
                          ) : (
                            <p className="mt-2 text-[12.5px] text-muted">{t("common.noData")}</p>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {loading ? (
            <div className="mt-3 flex items-center gap-2 text-[11.5px] text-faint">
              <span className="spinner h-3 w-3" aria-hidden />
              {t("common.loading")}
            </div>
          ) : null}
          {creators.some((creator) => creator.evaluated === 0) ? (
            <p className="mt-4 text-center text-[11.5px] text-faint">{t("creators.noAccuracy")}</p>
          ) : null}
        </>
      )}
    </div>
  );
}
