"use client";

import { useApp } from "./AppProvider";
import { clampPercentPosition, dominantPercent, sentimentLabelKey, sentimentShortKey, sentimentTone } from "@/lib/format";

const TRACK =
  "linear-gradient(90deg, rgba(228,135,116,0.85) 0%, rgba(228,135,116,0.32) 38%, rgba(243,237,225,0.12) 50%, rgba(124,196,155,0.32) 62%, rgba(124,196,155,0.85) 100%)";

export function SentimentGauge({
  sentiment,
  method,
  compact = false,
}: {
  sentiment: number | null | undefined;
  method?: string | null;
  compact?: boolean;
}) {
  const { t } = useApp();
  const pct = dominantPercent(sentiment);
  const pos = clampPercentPosition(sentiment);
  const tone = sentimentTone(sentiment);
  const has = sentiment !== null && sentiment !== undefined && Number.isFinite(sentiment);
  const knobColor = tone === "green" ? "#7CC49B" : tone === "coral" ? "#E48774" : "#F3EDE1";
  const label = t(sentimentLabelKey(sentiment));

  return (
    <div className="w-full">
      <div className="mb-2.5 flex items-end justify-between gap-3">
        <div className="min-w-0">
          {!compact ? (
            <>
              <div className="eyebrow">{t("asset.overall")}</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="serif text-[1.7rem] font-medium leading-none text-cream sm:text-[2rem]">
                  {has ? `${pct}%` : "—"}
                </span>
                <span className={`text-sm font-medium ${tone === "green" ? "text-green" : tone === "coral" ? "text-coral" : "text-muted"}`}>
                  {t(sentimentShortKey(sentiment))}
                </span>
              </div>
            </>
          ) : (
            <div className="flex items-baseline gap-2">
              <span className="serif text-xl font-medium leading-none text-cream">{has ? `${pct}%` : "—"}</span>
              <span className={`text-xs font-medium ${tone === "green" ? "text-green" : tone === "coral" ? "text-coral" : "text-muted"}`}>{label}</span>
            </div>
          )}
        </div>
        {method ? (
          <span className="chip shrink-0 !border-cream/[0.08] !bg-cream/[0.03] !text-[10px] !text-faint">
            {t(method === "claude" ? "method.claude" : method === "lexicon" ? "method.lexicon" : "method.none")}
          </span>
        ) : null}
      </div>

      <div className="relative h-[9px] w-full rounded-full" style={{ background: has ? TRACK : "rgba(243,237,225,0.1)" }} role="img" aria-label={`${label}${has ? ` ${pct}%` : ""}`}>
        <div className="absolute left-1/2 top-1/2 h-3.5 w-px -translate-x-1/2 -translate-y-1/2 bg-bg/70" aria-hidden />
        {has ? (
          <span
            className="absolute top-1/2 z-10 h-[17px] w-[17px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-bg shadow-[0_0_0_1.5px_rgba(243,237,225,0.7),0_4px_12px_rgba(0,0,0,0.5)] transition-[left] duration-500"
            style={{ left: `${pos}%`, backgroundColor: knobColor }}
            aria-hidden
          />
        ) : null}
      </div>

      <div className="mt-1.5 flex items-center justify-between text-[10.5px] font-medium uppercase tracking-[0.09em] text-faint">
        <span>{t("sentiment.gaugeNegative")}</span>
        <span className="hidden sm:inline">{t("sentiment.gaugeNeutral")}</span>
        <span>{t("sentiment.gaugePositive")}</span>
      </div>
    </div>
  );
}

export function SentimentTag({ sentiment, className = "" }: { sentiment: number | null | undefined; className?: string }) {
  const { t } = useApp();
  const tone = sentimentTone(sentiment);
  const classes =
    tone === "green"
      ? "border-green/25 bg-green/10 text-green"
      : tone === "coral"
        ? "border-coral/25 bg-coral/10 text-coral"
        : "border-cream/10 bg-cream/[0.04] text-muted";
  const dot = tone === "green" ? "#7CC49B" : tone === "coral" ? "#E48774" : "#9CA8A0";
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 ${classes} ${className}`}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: dot }} aria-hidden />
      {t(sentimentLabelKey(sentiment))}
    </span>
  );
}
