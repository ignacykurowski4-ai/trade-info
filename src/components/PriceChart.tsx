import { formatPrice } from "@/lib/format";

export function PriceChart({
  data,
  label,
  unit,
}: {
  data: Array<{ date: string; close: number }>;
  label: string;
  unit?: string;
}) {
  if (!data || data.length < 2) {
    return <div className="flex h-44 items-center justify-center rounded-2xl border border-dashed border-cream/10 text-sm text-muted">{label}</div>;
  }

  const W = 680;
  const H = 236;
  const padL = 10;
  const padR = 10;
  const padT = 18;
  const padB = 30;
  const closes = data.map((d) => d.close);
  const rawMin = Math.min(...closes);
  const rawMax = Math.max(...closes);
  const span = rawMax - rawMin || Math.abs(rawMax) * 0.02 || 1;
  const min = rawMin - span * 0.1;
  const max = rawMax + span * 0.1;
  const x = (index: number) => padL + (index / (data.length - 1)) * (W - padL - padR);
  const y = (value: number) => padT + (1 - (value - min) / (max - min)) * (H - padT - padB);

  const linePath = data.map((point, index) => `${index === 0 ? "M" : "L"} ${x(index).toFixed(2)} ${y(point.close).toFixed(2)}`).join(" ");
  const areaPath = `${linePath} L ${x(data.length - 1).toFixed(2)} ${(H - padB).toFixed(2)} L ${x(0).toFixed(2)} ${(H - padB).toFixed(2)} Z`;
  const last = data[data.length - 1];
  const first = data[0];
  const changingUp = last.close >= first.close;
  const lineColor = changingUp ? "#7CC49B" : "#E48774";
  const gradientId = "priceAreaFill";

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${label}: ${formatPrice(first.close)} → ${formatPrice(last.close)}`}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={lineColor} stopOpacity="0.28" />
            <stop offset="100%" stopColor={lineColor} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((ratio) => (
          <line
            key={ratio}
            x1={padL}
            x2={W - padR}
            y1={padT + ratio * (H - padT - padB)}
            y2={padT + ratio * (H - padT - padB)}
            stroke="rgba(243,237,225,0.07)"
            strokeDasharray="3 5"
          />
        ))}
        <line x1={padL} x2={W - padR} y1={H - padB} y2={H - padB} stroke="rgba(243,237,225,0.12)" />
        <path d={areaPath} fill={`url(#${gradientId})`} />
        <path d={linePath} fill="none" stroke={lineColor} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(data.length - 1)} cy={y(last.close)} r="4.2" fill={lineColor} stroke="#111715" strokeWidth="2" />
        <circle cx={x(data.length - 1)} cy={y(last.close)} r="8.5" fill={lineColor} opacity="0.16" />
        <text x={padL} y={12} fill="#9CA8A0" fontSize="10.5" fontWeight="600" letterSpacing="0.04em">
          {formatPrice(rawMax)} {unit || ""}
        </text>
        <text x={padL} y={H - padB - 7} fill="#6F7D75" fontSize="10.5" fontWeight="600" letterSpacing="0.04em">
          {formatPrice(rawMin)} {unit || ""}
        </text>
        <text x={padL} y={H - 9} fill="#9CA8A0" fontSize="10.5">
          {first.date}
        </text>
        <text x={W - padR} y={H - 9} textAnchor="end" fill="#9CA8A0" fontSize="10.5">
          {last.date}
        </text>
      </svg>
    </div>
  );
}
