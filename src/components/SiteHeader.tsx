"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ChangeEvent } from "react";
import { useApp } from "./AppProvider";
import { LANGS, LANG_LABELS } from "@/lib/language";
import type { Lang } from "@/lib/types";

const NAV: Array<{ href: string; key: "nav.briefing" | "nav.watched" | "nav.creators" }> = [
  { href: "/", key: "nav.briefing" },
  { href: "/watched", key: "nav.watched" },
  { href: "/creators", key: "nav.creators" },
];

function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SiteHeader() {
  const pathname = usePathname() ?? "/";
  const { lang, setLang, t } = useApp();

  return (
    <header className="sticky top-0 z-40 border-b border-cream/[0.07] bg-bg/80 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3 sm:px-6 lg:px-8">
        <Link href="/" className="group flex min-w-0 items-center gap-2.5" aria-label="Trade Info">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon.svg" alt="" width={36} height={36} className="h-9 w-9 shrink-0 rounded-[11px] shadow-[0_8px_20px_-8px_rgba(217,168,106,0.55)] ring-1 ring-copper/20" />
          <span className="flex min-w-0 flex-col leading-none">
            <span className="serif truncate text-[1.35rem] font-semibold tracking-[-0.01em] text-cream group-hover:text-copper-soft">
              Trade Info
            </span>
            <span className="mt-1 hidden text-[9.5px] font-semibold uppercase tracking-[0.19em] text-copper/80 sm:block">
              {t("brand.tagline")}
            </span>
          </span>
        </Link>

        <nav className="order-3 flex w-full items-center gap-1 overflow-x-auto sm:order-none sm:ml-4 sm:w-auto sm:overflow-visible" aria-label="Main">
          {NAV.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`relative shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                  active ? "bg-cream/[0.07] text-cream" : "text-muted hover:bg-cream/[0.04] hover:text-cream"
                }`}
              >
                {t(item.key)}
                {active ? <span className="absolute inset-x-4 bottom-[3px] h-[2px] rounded-full bg-copper" aria-hidden /> : null}
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <label className="sr-only" htmlFor="lang-select">
            {t("lang.label")}
          </label>
          <div className="relative">
            <select
              id="lang-select"
              value={lang}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => setLang(event.target.value as Lang)}
              className="cursor-pointer appearance-none rounded-full border border-cream/10 bg-cream/[0.045] py-1.5 pl-3 pr-8 text-xs font-medium text-cream/90 transition-colors hover:border-copper/40 hover:bg-cream/[0.07]"
              aria-label={t("lang.label")}
            >
              {LANGS.map((code) => (
                <option key={code} value={code}>
                  {LANG_LABELS[code]}
                </option>
              ))}
            </select>
            <svg viewBox="0 0 12 12" className="pointer-events-none absolute right-3 top-1/2 h-2.5 w-2.5 -translate-y-1/2 text-muted" aria-hidden>
              <path d="M2 4.2 6 8.2l4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        </div>
      </div>
    </header>
  );
}

