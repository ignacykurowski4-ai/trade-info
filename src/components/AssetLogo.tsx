import { BRAND_ICONS } from "@/lib/brandIcons";

const SIZES = {
  xs: { box: 24, text: "text-[9px]", icon: 13 },
  sm: { box: 32, text: "text-[10.5px]", icon: 17 },
  md: { box: 40, text: "text-xs", icon: 21 },
  lg: { box: 56, text: "text-base", icon: 30 },
  xl: { box: 76, text: "text-xl", icon: 40 },
} as const;

const INITIAL_PALETTE = ["#D9A86A", "#7CC49B", "#E48774", "#8FA6D9", "#C39BD3", "#6FB7B4", "#D6B56D", "#E39AAE", "#9DBF7C", "#E0A078"];

function hashSymbol(symbol: string): number {
  let hash = 0;
  for (let i = 0; i < symbol.length; i++) hash = (hash * 31 + symbol.charCodeAt(i)) >>> 0;
  return hash;
}

function hexLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return 0;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function AssetLogo({ symbol, size = "md", className = "" }: { symbol: string; size?: keyof typeof SIZES; className?: string }) {
  const upper = symbol.toUpperCase();
  const icon = BRAND_ICONS[upper];
  const dims = SIZES[size];
  const style = { width: dims.box, height: dims.box };

  if (icon) {
    const fill = hexLuminance(icon.hex) > 0.82 ? "#19221f" : `#${icon.hex}`;
    return (
      <span
        className={`relative inline-flex shrink-0 items-center justify-center rounded-full bg-[#f6f1e7] shadow-[0_6px_18px_-8px_rgba(0,0,0,0.65)] ring-1 ring-black/20 ${className}`}
        style={style}
        aria-hidden
      >
        <svg viewBox="0 0 24 24" width={dims.icon} height={dims.icon} role="img" aria-label={icon.title}>
          <path d={icon.path} fill={fill} />
        </svg>
        <span className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset ring-white/50" />
      </span>
    );
  }

  const color = INITIAL_PALETTE[hashSymbol(upper) % INITIAL_PALETTE.length];
  const initials = upper.replace(/[^A-Z0-9]/g, "").slice(0, 2) || "?";
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full font-semibold tracking-[-0.02em] ${dims.text} ${className}`}
      style={{
        ...style,
        color,
        backgroundColor: `${color}1c`,
        boxShadow: `inset 0 0 0 1px ${color}66, 0 6px 18px -10px ${color}44`,
      }}
      aria-hidden
    >
      {initials}
    </span>
  );
}
