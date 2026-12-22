"use client";

import { useApp } from "./AppProvider";
import { platformKey, platformTone } from "@/lib/format";

export function PlatformBadge({ platform, className = "" }: { platform: string | null | undefined; className?: string }) {
  const { t } = useApp();
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase leading-4 tracking-[0.08em] ${platformTone(platform)} ${className}`}
    >
      <span className="h-1 w-1 rounded-full bg-current opacity-80" aria-hidden />
      {t(platformKey(platform))}
    </span>
  );
}
