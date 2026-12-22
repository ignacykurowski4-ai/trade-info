"use client";

import { useApp } from "./AppProvider";

export function SiteFooter() {
  const { t } = useApp();
  return (
    <footer className="mt-8 border-t border-cream/[0.07] bg-bg/40">
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between">
          <div className="max-w-xl">
            <div className="flex items-center gap-2">
              <span className="serif text-lg font-semibold text-cream">Trade Info</span>
              <span className="h-1 w-1 rounded-full bg-copper" aria-hidden />
              <span className="eyebrow !tracking-[0.16em]">{t("brand.tagline")}</span>
            </div>
            <p className="mt-2.5 text-[12.5px] leading-relaxed text-muted">{t("footer.note")}</p>
          </div>
          <div className="flex shrink-0 flex-col gap-1 text-[12px] leading-relaxed text-faint md:items-end">
            <span>{t("footer.disclaimer")}</span>
            <span>{t("footer.data")}</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
