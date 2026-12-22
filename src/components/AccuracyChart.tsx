"use client";

import { useApp } from "./AppProvider";
import type { TimelineBucket } from "@/lib/types";
import { formatMonthLabel } from "@/lib/format";

export function AccuracyChart({ timeline }: { timeline: TimelineBucket[] }) {
  const { t, lang } = useApp();

  if (!timeline.length) {
    return (
      <div className="flex min-h-[170px] items-center justify-center rounded-2xl border border-dashed border-cream/10 bg-bg/20 px-5 py-7 text-center text-[13px] leading-relaxed text-muted">
        {t("asset.noTimeline")}
      </div>
    );
  }

  const W = 720;
  const H = 252;
  const padL = 38;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const n = timeline.length;
  const maxEval = Math.max(1, ...timeline.map((b) => b.evaluated));
  const slot = plotW / n;
  const barW = Math.max(5, Math.min(34, slot * 0.52));
  const xCenter = (index: number) => padL + slot * index + slot / 2;
  const yAcc = (value: number) => padT + (1 - value / 100) * plotH;
  const yBar = (value: number) => padT + plotH - (value / maxEval) * plotH * 0.82;

  const linePath = timeline
    .map((bucket, index) => `${index === 0 ? "M" : "L"} ${xCenter(index).toFixed(2)} ${yAcc(bucket.cumulativeAccuracy ?? 0).toFixed(2)}`)
    .join(" ");
  const areaPath =
    n > 1
      ? `${linePath} L ${xCenter(n - 1).toFixed(2)} ${(padT + plotH).toFixed(2)} L ${xCenter(0).toFixed(2)} ${(padT + plotH).toFixed(2)} Z`
      : "";
  const labelStride = Math.max(1, Math.ceil(n / 6));

  const last = timeline[timeline.length - 1];
  const totalEvaluated = timeline.reduce((sum, b) => sum + b.evaluated, 0);

  return (
    <div className="w-full">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-[3px] w-5 rounded-full bg-copper" aria-hidden />
            {t("asset.accuracy")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-green/60" aria-hidden />
            {t("asset.evaluated")}
          </span>
        </div>
        <span className="tabular text-faint">
          {totalEvaluated} {t("asset.evaluated")}
          {last?.cumulativeAccuracy !== null && last?.cumulativeAccuracy !== undefined ? (
            <>
              {" · "}
              <span className="font-semibold text-copper-soft">{last.cumulativeAccuracy}%</span>
            </>
          ) : null}
        </span>
      </div>

      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full min-w-[560px]" role="img" aria-label={t("asset.accuracyChart")}>
          <defs>
            <linearGradient id="accuracyArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#D9A86A" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#D9A86A" stopOpacity="0" />
            </linearGradient>
          </defs>

          {[0, 50, 100].map((tick) => (
            <g key={tick}>
              <line x1={padL} x2={W - padR} y1={yAcc(tick)} y2={yAcc(tick)} stroke="rgba(243,237,225,0.08)" strokeDasharray="3 5" />
              <text x={padL - 8} y={yAcc(tick) + 3.5} textAnchor="end" fill="#6F7D75" fontSize="10" fontWeight="600">
                {tick}%
              </text>
            </g>
          ))}
          <line x1={padL} x2={W - padR} y1={padT + plotH} y2={padT + plotH} stroke="rgba(243,237,225,0.14)" />

          {timeline.map((bucket, index) => {
            const barTop = yBar(bucket.evaluated);
            return (
              <g key={bucket.key}>
                <rect
                  x={xCenter(index) - barW / 2}
                  y={barTop}
                  width={barW}
                  height={Math.max(1, padT + plotH - barTop)}
                  rx="3"
                  fill="#7CC49B"
                  fillOpacity="0.42"
                >
                  <title>{`${formatMonthLabel(bucket.key, lang)}: ${bucket.evaluated} ${t("asset.evaluated")}`}</title>
                </rect>
                {index % labelStride === 0 || index === n - 1 ? (
                  <text x={xCenter(index)} y={H - 10} textAnchor="middle" fill="#9CA8A0" fontSize="10.5">
                    {formatMonthLabel(bucket.key, lang)}
                  </text>
                ) : null}
              </g>
            );
          })}

          {areaPath ? <path d={areaPath} fill="url(#accuracyArea)" /> : null}
          <path d={linePath} fill="none" stroke="#D9A86A" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          {timeline.map((bucket, index) => (
            <g key={`dot-${bucket.key}`}>
              <circle cx={xCenter(index)} cy={yAcc(bucket.cumulativeAccuracy ?? 0)} r="4" fill="#19221F" stroke="#D9A86A" strokeWidth="2.2" />
              <circle cx={xCenter(index)} cy={yAcc(bucket.cumulativeAccuracy ?? 0)} r="11" fill="transparent">
                <title>{`${formatMonthLabel(bucket.key, lang)}: ${bucket.cumulativeAccuracy ?? 0}% (${bucket.hits}/${bucket.evaluated})`}</title>
              </circle>
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}
