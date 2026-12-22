import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

export function json<T>(data: T, init: ResponseInit = {}): NextResponse {
  const headers = new Headers(init.headers);
  headers.set("cache-control", "no-store, max-age=0");
  return NextResponse.json(data, { ...init, headers });
}

export function errorJson(message: string, status: number, extra: Record<string, unknown> = {}): NextResponse {
  return json({ error: message, ...extra }, { status });
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip")?.trim() || "local";
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  try {
    return timingSafeEqual(left, right);
  } catch {
    return false;
  }
}

/**
 * Sprawdza opcjonalny token (ADMIN_TOKEN, SCAN_TOKEN, BACKFILL_TOKEN).
 * Gdy zmienna nie jest ustawiona, endpoint jest otwarty (self-host).
 * Token można podać w nagłówku x-<nazwa>-token, Authorization: Bearer albo ?token=.
 */
export function checkToken(request: Request, envName: "ADMIN_TOKEN" | "SCAN_TOKEN" | "BACKFILL_TOKEN"): { ok: boolean; configured: boolean } {
  const expected = process.env[envName]?.trim();
  if (!expected) return { ok: true, configured: false };
  const headerName = envName === "ADMIN_TOKEN" ? "x-admin-token" : envName === "SCAN_TOKEN" ? "x-scan-token" : "x-backfill-token";
  const provided =
    request.headers.get(headerName)?.trim() ||
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    new URL(request.url).searchParams.get("token")?.trim() ||
    "";
  return { ok: provided.length > 0 && safeEqual(provided, expected), configured: true };
}

// ── Limit analiz na użytkownika: 10/min i 100/dzień na IP ──────────────────

interface RateEntry {
  minute: number[];
  dayKey: string;
  dayCount: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __tradeInfoRateLimits: Map<string, RateEntry> | undefined;
}

const PER_MINUTE = 10;
const PER_DAY = 100;

export function checkAnalyzeRateLimit(ip: string): { allowed: boolean; retryAfterSec: number; scope: "minute" | "day" | null } {
  if (!globalThis.__tradeInfoRateLimits) globalThis.__tradeInfoRateLimits = new Map();
  const map = globalThis.__tradeInfoRateLimits;
  const now = Date.now();
  const dayKey = new Date(now).toISOString().slice(0, 10);
  let entry = map.get(ip);
  if (!entry || entry.dayKey !== dayKey) {
    entry = { minute: [], dayKey, dayCount: 0 };
    map.set(ip, entry);
  }
  entry.minute = entry.minute.filter((t) => now - t < 60_000);
  if (entry.minute.length >= PER_MINUTE) {
    const oldest = entry.minute[0];
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((60_000 - (now - oldest)) / 1000)), scope: "minute" };
  }
  if (entry.dayCount >= PER_DAY) {
    return { allowed: false, retryAfterSec: 3600, scope: "day" };
  }
  entry.minute.push(now);
  entry.dayCount++;
  // Czyszczenie starych wpisów, żeby mapa nie rosła bez końca.
  if (map.size > 5000) {
    for (const [key, value] of map) {
      if (value.dayKey !== dayKey && now - (value.minute.at(-1) ?? 0) > 3_600_000) map.delete(key);
    }
  }
  return { allowed: true, retryAfterSec: 0, scope: null };
}

export async function readJsonBody<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

export function parseSymbolsParam(request: Request): string[] | undefined {
  const url = new URL(request.url);
  const raw = url.searchParams.get("symbols");
  if (raw === null) return undefined;
  const symbols = raw
    .split(/[,\s]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 60);
  return symbols.length ? symbols : undefined;
}

/** Token w nagłówku x-admin-token / Bearer / ?token= — do GET /api/scan. */
export function tokenFromRequest(request: Request, envName: "ADMIN_TOKEN" | "SCAN_TOKEN" | "BACKFILL_TOKEN"): string | null {
  if (checkToken(request, envName).ok) return "ok";
  return null;
}
